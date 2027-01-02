package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"math"
	"net/http"
	"reflect"
	"regexp"
	"slices"
	"strconv"
	"time"
)

// Lumières de la maison (Philips Hue) : des boutons du pavé les allument, rappellent une
// scène ou règlent leur luminosité, et une lampe peut servir de témoin au micro. Comme
// pour le mixeur, tout passe par des listes fermées : un bouton ne désigne qu'une lampe,
// un groupe ou une scène par l'identifiant que le pont lui-même a donné.

const (
	lightRefLight = "light/"
	lightRefGroup = "grouped_light/"

	lightKindHome  = "home"
	lightKindRoom  = "room"
	lightKindZone  = "zone"
	lightKindLight = "light"

	minBrightness = 1 // 0 ne veut pas dire « éteint » pour le pont, mais « au plus faible »
	maxBrightness = 100

	// La température d'un blanc se compte en mireks : 153 (froid, 6500 K) à 500 (chaud, 2000 K).
	minMirek     = 153
	maxMirek     = 500
	maxMirekStep = maxMirek - minMirek

	maxLightFade  = 10 * time.Minute // fondu le plus long qu'un bouton peut demander
	maxLightFlash = 60               // secondes de clignotement, au plus
	effectNone    = "no_effect"      // ce qu'on écrit au pont pour arrêter un effet

	lightsInterval   = 2 * time.Second
	lightEcho        = 1200 * time.Millisecond // le pont met un instant à redire l'état qu'on vient de lui donner
	lightCallTimeout = 8 * time.Second
)

const uuidShape = `[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}`

var (
	lightRefPattern   = regexp.MustCompile(`^(light|grouped_light)/` + uuidShape + `$`)
	lightScenePattern = regexp.MustCompile(`^` + uuidShape + `$`)
	hexColorPattern   = regexp.MustCompile(`^#[0-9a-fA-F]{6}$`)
)

// lightEffects sont les effets que le pont sait lancer sur une lampe, chacune ne connaissant
// que certains d'entre eux.
var lightEffects = []string{"candle", "fire", "prism", "sparkle", "opal", "glisten", "underwater", "cosmos", "sunbeam", "enchant"}

// LightTarget est ce qu'un bouton peut commander : une lampe, une pièce, une zone ou la maison.
type LightTarget struct {
	Ref        string   `json:"ref"` // « light/… » ou « grouped_light/… », tel que le pont le nomme
	Name       string   `json:"name"`
	Kind       string   `json:"kind"`
	On         bool     `json:"on"`
	Dimmable   bool     `json:"dimmable"`
	Brightness int      `json:"brightness"` // de 1 à 100
	Color      bool     `json:"color"`      // sait changer de couleur
	White      bool     `json:"white"`      // sait changer de température de blanc
	Mirek      int      `json:"mirek,omitempty"`
	Effects    []string `json:"effects,omitempty"` // effets que la lampe sait jouer
	Effect     string   `json:"effect,omitempty"`  // celui qu'elle joue en ce moment
}

// LightScene est une scène enregistrée dans l'application Hue.
type LightScene struct {
	ID    string `json:"id"`
	Name  string `json:"name"`
	Group string `json:"group"` // pièce ou zone à laquelle elle appartient
}

// LightsState est ce que la tablette sait des lumières.
type LightsState struct {
	Paired  bool          `json:"paired"`
	Bridge  string        `json:"bridge,omitempty"`  // adresse du pont relié
	Problem string        `json:"problem,omitempty"` // pourquoi le pont ne répond pas
	Targets []LightTarget `json:"targets"`
	Scenes  []LightScene  `json:"scenes"`
}

// LightChange est ce qu'on demande à une lumière ; un champ vide ne change rien.
type LightChange struct {
	On         *bool
	Brightness *int
	Color      string        // #rrggbb
	Mirek      int           // température de blanc ; 0 : inchangée
	Fade       time.Duration // durée du fondu ; 0 : celle du pont
	Brighter   int           // cran de luminosité, en points : négatif pour assombrir
	Warmer     int           // cran de température, en mireks : négatif pour refroidir
	Effect     string        // effet à jouer ; effectNone pour l'arrêter
	Flash      *LightFlash   // clignotement
}

// LightFlash fait clignoter une lumière : un seul battement (Seconds nul), ou pendant
// quelques secondes, dans sa couleur, dans une couleur donnée ou entre deux couleurs.
type LightFlash struct {
	Seconds int
	Colors  []string // #rrggbb, deux au plus
}

// empty dit si la demande ne change rien.
func (c LightChange) empty() bool {
	return c.On == nil && c.Brightness == nil && c.Color == "" && c.Mirek == 0 && c.Brighter == 0 && c.Warmer == 0 && c.Effect == "" && c.Flash == nil
}

// check refuse ce que le pont ne saurait pas exécuter.
func (c LightChange) check() error {
	switch {
	case c.empty():
		return errors.New("rien à changer")
	case c.Brightness != nil && (*c.Brightness < minBrightness || *c.Brightness > maxBrightness):
		return fmt.Errorf("luminosité hors limites : %d", *c.Brightness)
	case c.Color != "" && !hexColorPattern.MatchString(c.Color):
		return fmt.Errorf("couleur invalide : %q", c.Color)
	case c.Mirek != 0 && (c.Mirek < minMirek || c.Mirek > maxMirek):
		return fmt.Errorf("température de blanc hors limites : %d", c.Mirek)
	case c.Color != "" && c.Mirek != 0:
		return errors.New("une couleur ou un blanc, pas les deux")
	case c.Fade < 0 || c.Fade > maxLightFade:
		return fmt.Errorf("fondu hors limites : %v", c.Fade)
	case c.Brighter < -maxBrightness || c.Brighter > maxBrightness:
		return fmt.Errorf("cran de luminosité hors limites : %d", c.Brighter)
	case c.Warmer < -maxMirekStep || c.Warmer > maxMirekStep:
		return fmt.Errorf("cran de température hors limites : %d", c.Warmer)
	case c.Effect != "" && c.Effect != effectNone && !slices.Contains(lightEffects, c.Effect):
		return fmt.Errorf("effet inconnu : %q", c.Effect)
	}
	if c.Flash == nil {
		return nil
	}
	if c.Flash.Seconds < 0 || c.Flash.Seconds > maxLightFlash || len(c.Flash.Colors) > 2 {
		return errors.New("clignotement hors limites")
	}
	if c.Flash.Seconds == 0 && len(c.Flash.Colors) > 0 {
		return errors.New("un seul battement se fait dans la couleur de la lampe")
	}
	for _, color := range c.Flash.Colors {
		if !hexColorPattern.MatchString(color) {
			return fmt.Errorf("couleur invalide : %q", color)
		}
	}
	return nil
}

// SceneRecall dit comment rappeler une scène de lumières.
type SceneRecall struct {
	Lively     bool          // scène animée : les couleurs de sa palette circulent entre les lampes
	Brightness int           // luminosité imposée ; 0 : celle de la scène
	Fade       time.Duration // durée du fondu ; 0 : celle du pont
}

func (r SceneRecall) check() error {
	if r.Brightness != 0 && (r.Brightness < minBrightness || r.Brightness > maxBrightness) {
		return fmt.Errorf("luminosité hors limites : %d", r.Brightness)
	}
	if r.Fade < 0 || r.Fade > maxLightFade {
		return fmt.Errorf("fondu hors limites : %v", r.Fade)
	}
	return nil
}

// Lights est le pont des lumières.
type Lights interface {
	Paired() bool
	Host() string
	Find(ctx context.Context) ([]string, error)
	Pair(ctx context.Context, host string) error
	Forget() error
	Home(ctx context.Context) ([]LightTarget, []LightScene, error)
	Set(ctx context.Context, ref string, change LightChange) error
	Recall(ctx context.Context, scene string, how SceneRecall) error
}

type noLights struct{}

func (noLights) Paired() bool                           { return false }
func (noLights) Host() string                           { return "" }
func (noLights) Find(context.Context) ([]string, error) { return nil, invalid(errNotPaired) }
func (noLights) Pair(context.Context, string) error     { return invalid(errNotPaired) }
func (noLights) Forget() error                          { return nil }
func (noLights) Home(context.Context) ([]LightTarget, []LightScene, error) {
	return nil, nil, invalid(errNotPaired)
}
func (noLights) Set(context.Context, string, LightChange) error { return invalid(errNotPaired) }
func (noLights) Recall(context.Context, string, SceneRecall) error {
	return invalid(errNotPaired)
}

// MicLight fait d'une lampe le témoin d'un micro : une couleur quand il est coupé, une
// autre (ou éteinte) quand il est ouvert.
type MicLight struct {
	Strip int    `json:"strip"` // entrée surveillée
	Light string `json:"light"` // lampe témoin ; vide : pas de témoin
	Muted string `json:"muted"` // couleur quand le micro est coupé, #rrggbb ; vide : lampe éteinte
	Open  string `json:"open"`  // couleur quand il est ouvert ; vide : lampe éteinte
}

func normalizeMicLight(witness MicLight) (MicLight, error) {
	if witness.Light == "" {
		return MicLight{}, nil
	}
	if witness.Strip < 0 || witness.Strip >= maxChannels {
		return witness, fmt.Errorf("entrée hors limites : %d", witness.Strip)
	}
	if !lightRefPattern.MatchString(witness.Light) {
		return witness, errors.New("lampe témoin invalide")
	}
	for _, color := range []string{witness.Muted, witness.Open} {
		if color != "" && !hexColorPattern.MatchString(color) {
			return witness, fmt.Errorf("couleur invalide : %q", color)
		}
	}
	if witness.Muted == witness.Open {
		return witness, errors.New("le témoin doit changer entre micro coupé et micro ouvert")
	}
	return witness, nil
}

// xyFromHex traduit une couleur d'écran (#rrggbb, sRGB) dans le repère de couleurs du pont
// (CIE xy). Le pont ramène lui-même le point à ce que la lampe sait produire.
func xyFromHex(color string) (x, y float64, err error) {
	if !hexColorPattern.MatchString(color) {
		return 0, 0, fmt.Errorf("couleur invalide : %q", color)
	}
	var channels [3]float64
	for i := range channels {
		value, err := strconv.ParseUint(color[1+2*i:3+2*i], 16, 8)
		if err != nil {
			return 0, 0, err
		}
		channel := float64(value) / 255
		// Correction gamma de sRGB : l'écran code les teintes, le pont attend de la lumière.
		if channel > 0.04045 {
			channel = math.Pow((channel+0.055)/1.055, 2.4)
		} else {
			channel /= 12.92
		}
		channels[i] = channel
	}
	red, green, blue := channels[0], channels[1], channels[2]
	bigX := 0.4124*red + 0.3576*green + 0.1805*blue
	bigY := 0.2126*red + 0.7152*green + 0.0722*blue
	bigZ := 0.0193*red + 0.1192*green + 0.9505*blue
	sum := bigX + bigY + bigZ
	if sum == 0 {
		return 0.3127, 0.3290, nil // noir : le blanc de référence, la luminosité fait le reste
	}
	return math.Round(bigX/sum*10000) / 10000, math.Round(bigY/sum*10000) / 10000, nil
}

// FollowLights relit l'état des lumières tant qu'une tablette regarde, et le diffuse.
func (h *Hub) FollowLights(ctx context.Context, every time.Duration) {
	ticker := time.NewTicker(every)
	defer ticker.Stop()
	for {
		force := false
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		case <-h.lightsPoke:
			force = true
		}
		h.readLights(ctx, force)
	}
}

func (h *Hub) pokeLights() {
	select {
	case h.lightsPoke <- struct{}{}:
	default: // une relecture est déjà demandée
	}
}

func (h *Hub) readLights(ctx context.Context, force bool) {
	var watched bool
	var quiet time.Time
	if h.do(ctx, func() error {
		watched, quiet = len(h.subscribers) > 0, h.lightsQuiet
		return nil
	}) != nil {
		return
	}
	paired := h.lights.Paired()
	if paired && !force && (!watched || time.Now().Before(quiet)) {
		return
	}
	state := LightsState{Paired: paired, Bridge: h.lights.Host(), Targets: []LightTarget{}, Scenes: []LightScene{}}
	var problem error
	if paired {
		callCtx, cancel := context.WithTimeout(ctx, lightCallTimeout)
		targets, scenes, err := h.lights.Home(callCtx)
		cancel()
		if err != nil {
			problem = err
		} else {
			state.Targets, state.Scenes = targets, scenes
		}
	}
	_ = h.do(ctx, func() error {
		// Une commande est partie pendant la lecture : ce qu'on vient de lire date d'avant.
		if !force && time.Now().Before(h.lightsQuiet) {
			return nil
		}
		if problem != nil {
			// Le pont ne répond pas un instant : on garde ce qu'on savait, pour que les boutons
			// et les listes de l'éditeur ne se vident pas.
			if h.lightsState.Paired {
				state.Targets, state.Scenes = h.lightsState.Targets, h.lightsState.Scenes
			}
			state.Problem = problem.Error()
			if h.lightsState.Problem == "" {
				log.Printf("lumières : %v", problem)
			}
		}
		h.setLights(state)
		return nil
	})
}

// setLights retient l'état des lumières et le diffuse s'il a changé. Dans la goroutine du hub.
func (h *Hub) setLights(state LightsState) {
	if reflect.DeepEqual(h.lightsState, state) {
		return
	}
	h.lightsState = state
	h.refresh = true // l'état « allumé » des boutons de lumière en dépend
	h.broadcast(event("lights", state))
}

// LightsNow relit le pont et rend l'état des lumières : pour l'éditeur, qui veut des listes à jour.
func (h *Hub) LightsNow(ctx context.Context) (LightsState, error) {
	h.readLights(ctx, true)
	var state LightsState
	err := h.do(ctx, func() error {
		state = h.lightsState
		return nil
	})
	if state.Targets == nil {
		state.Targets = []LightTarget{}
	}
	if state.Scenes == nil {
		state.Scenes = []LightScene{}
	}
	return state, err
}

func (h *Hub) PairLights(ctx context.Context, host string) error {
	callCtx, cancel := context.WithTimeout(ctx, lightCallTimeout)
	defer cancel()
	if err := h.lights.Pair(callCtx, host); err != nil {
		return err
	}
	log.Print("lumières : pont Hue relié")
	h.readLights(ctx, true)
	return nil
}

func (h *Hub) ForgetLights(ctx context.Context) error {
	if err := h.lights.Forget(); err != nil {
		return err
	}
	log.Print("lumières : pont Hue oublié")
	h.readLights(ctx, true)
	return nil
}

// SetLight commande une lampe ou un groupe, puis montre tout de suite le résultat attendu :
// le pont ne le redit qu'un instant plus tard.
func (h *Hub) SetLight(ctx context.Context, ref string, change LightChange) error {
	if !lightRefPattern.MatchString(ref) {
		return invalid(errors.New("lumière inconnue"))
	}
	if err := change.check(); err != nil {
		return invalid(err)
	}
	callCtx, cancel := context.WithTimeout(ctx, lightCallTimeout)
	defer cancel()
	if err := h.lights.Set(callCtx, ref, change); err != nil {
		return err
	}
	err := h.do(ctx, func() error {
		h.expectLight(ref, change)
		return nil
	})
	time.AfterFunc(lightEcho, h.pokeLights)
	return err
}

// expectLight inscrit dans l'état ce qu'une commande acceptée va donner. Dans la goroutine du hub.
func (h *Hub) expectLight(ref string, change LightChange) {
	state := h.lightsState
	state.Targets = append([]LightTarget{}, state.Targets...)
	for i := range state.Targets {
		if state.Targets[i].Ref != ref {
			continue
		}
		if change.On != nil {
			state.Targets[i].On = *change.On
		}
		if change.Brightness != nil {
			state.Targets[i].Brightness = *change.Brightness
		}
		if change.Brighter != 0 {
			state.Targets[i].Brightness = min(maxBrightness, max(minBrightness, state.Targets[i].Brightness+change.Brighter))
		}
		if change.Mirek != 0 {
			state.Targets[i].Mirek = change.Mirek
		}
		if change.Effect != "" {
			state.Targets[i].Effect = ""
			if change.Effect != effectNone {
				state.Targets[i].Effect, state.Targets[i].On = change.Effect, true
			}
		}
	}
	h.lightsQuiet = time.Now().Add(lightEcho)
	h.setLights(state)
}

func (h *Hub) RecallLightScene(ctx context.Context, scene string, how SceneRecall) error {
	if !lightScenePattern.MatchString(scene) {
		return invalid(errors.New("scène Hue inconnue"))
	}
	if err := how.check(); err != nil {
		return invalid(err)
	}
	callCtx, cancel := context.WithTimeout(ctx, lightCallTimeout)
	defer cancel()
	if err := h.lights.Recall(callCtx, scene, how); err != nil {
		return err
	}
	time.AfterFunc(lightEcho, h.pokeLights)
	return nil
}

// lightNow rend ce qu'on sait d'une lumière. Dans la goroutine du hub.
func (h *Hub) lightNow(ref string) LightTarget {
	for _, target := range h.lightsState.Targets {
		if target.Ref == ref {
			return target
		}
	}
	return LightTarget{}
}

// lightOn dit si une lumière est allumée : c'est l'état « allumé » de son bouton.
func (h *Hub) lightOn(ref string) bool { return h.lightNow(ref).On }

// SetMicLight choisit la lampe témoin du micro, et la met tout de suite dans la bonne couleur.
func (h *Hub) SetMicLight(ctx context.Context, witness MicLight) error {
	witness, err := normalizeMicLight(witness)
	if err != nil {
		return invalid(err)
	}
	return h.do(ctx, func() error {
		updated := h.config
		updated.MicLight = witness
		if err := h.saveConfig(updated); err != nil {
			return err
		}
		h.micMuted = nil // la prochaine lecture du mixeur posera la couleur
		h.micShow = true
		h.refresh = true
		return nil
	})
}

// followMic change la couleur de la lampe témoin quand le micro passe de coupé à ouvert, ou
// l'inverse. Au démarrage, elle n'y touche pas : seule une bascule, ou le choix du témoin
// dans les réglages, commande la lampe. Dans la goroutine du hub.
func (h *Hub) followMic(state State) {
	witness := h.config.MicLight
	if witness.Light == "" || witness.Strip >= len(state.Strips) {
		h.micMuted = nil
		return
	}
	muted := state.Strips[witness.Strip].Mute
	known := h.micMuted != nil
	if known && *h.micMuted == muted {
		return
	}
	h.micMuted = &muted
	if !known && !h.micShow {
		return
	}
	h.micShow = false
	if !h.lights.Paired() {
		return
	}
	color := witness.Open
	if muted {
		color = witness.Muted
	}
	lit := color != ""
	change, lights := LightChange{On: &lit, Color: color}, h.lights
	// Le pont répond en quelques dizaines de millisecondes, parfois bien plus : le mixeur n'attend pas.
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), lightCallTimeout)
		defer cancel()
		if err := lights.Set(ctx, witness.Light, change); err != nil {
			log.Printf("lampe témoin du micro : %v", err)
			return
		}
		time.AfterFunc(lightEcho, h.pokeLights)
	}()
}

func (s *Server) lights(w http.ResponseWriter, r *http.Request) {
	state, err := s.hub.LightsNow(r.Context())
	if err != nil {
		reply(w, err)
		return
	}
	writeJSON(w, state)
}

func (s *Server) findLights(w http.ResponseWriter, r *http.Request) {
	var request struct{}
	if !decode(w, r, &request) {
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), lightCallTimeout)
	defer cancel()
	hosts, err := s.hub.lights.Find(ctx)
	if err != nil {
		reply(w, invalid(err))
		return
	}
	writeJSON(w, map[string][]string{"hosts": hosts})
}

func (s *Server) pairLights(w http.ResponseWriter, r *http.Request) {
	var request struct {
		Host string `json:"host"`
	}
	if decode(w, r, &request) {
		reply(w, s.hub.PairLights(r.Context(), request.Host))
	}
}

func (s *Server) forgetLights(w http.ResponseWriter, r *http.Request) {
	var request struct{}
	if decode(w, r, &request) {
		reply(w, s.hub.ForgetLights(r.Context()))
	}
}

func (s *Server) setLight(w http.ResponseWriter, r *http.Request) {
	var request struct {
		Ref        string `json:"ref"`
		On         *bool  `json:"on"`
		Brightness *int   `json:"brightness"`
		Mirek      int    `json:"mirek"`
	}
	if decode(w, r, &request) {
		reply(w, s.hub.SetLight(r.Context(), request.Ref, LightChange{On: request.On, Brightness: request.Brightness, Mirek: request.Mirek}))
	}
}

func (s *Server) micLight(w http.ResponseWriter, r *http.Request) {
	var witness MicLight
	if decode(w, r, &witness) {
		reply(w, s.hub.SetMicLight(r.Context(), witness))
	}
}

func writeJSON(w http.ResponseWriter, value any) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	_ = json.NewEncoder(w).Encode(value)
}
