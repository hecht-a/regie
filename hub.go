package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"maps"
	"runtime"
	"slices"
	"strings"
	"time"
)

// ErrInvalidCommand enveloppe les demandes refusées avant tout appel à Voicemeeter.
var ErrInvalidCommand = errors.New("demande invalide")

var errStopped = errors.New("serveur arrêté")

const (
	pollInterval     = 40 * time.Millisecond // 25 rafraîchissements par seconde
	retryInterval    = 2 * time.Second       // entre deux tentatives de connexion à Voicemeeter
	pingInterval     = 10 * time.Second      // garde le flux ouvert quand rien ne bouge
	subscriberBuffer = 32

	restartEngineScript = "Command.Restart=1;"   // « Restart Audio Engine » de l'API Remote
	macroPulseTime      = 120 * time.Millisecond // durée d'appui d'un bouton macro à impulsion
	// Un bouton maintenu est relâché si l'interface ne renouvelle pas sa demande dans ce
	// délai (tablette en veille, Wi-Fi coupé). L'interface renouvelle trois fois plus vite.
	macroHoldTimeout = 1500 * time.Millisecond
	// Temps laissé pour actionner, dans MacroButtons, le bouton dont on cherche le numéro.
	macroLearnTimeout = 10 * time.Second
)

type subscriber chan []byte

type task struct {
	run   func() error
	reply chan error
}

// Hub possède la connexion à Voicemeeter et la configuration, et diffuse l'état aux
// interfaces ouvertes. Tout passe par sa goroutine, verrouillée sur un seul thread
// comme l'exige l'API.
type Hub struct {
	remote Remote
	store  ConfigStore
	tasks  chan task
	join   chan subscriber
	leave  chan subscriber
	done   chan struct{}

	config      Config
	subscribers map[subscriber]struct{}
	layout      Layout
	loggedIn    bool
	connected   bool
	refresh     bool // relire l'état complet au prochain passage
	lastAttempt time.Time
	lastPing    time.Time

	macroOn       map[int]bool              // état lu dans MacroButtons, par numéro de bouton
	macroReleases map[int]time.Time         // boutons tenus enfoncés par le serveur, avec l'échéance de relâchement
	macroFailed   bool                      // l'erreur de lecture a déjà été journalisée
	learning      *macroLearning            // détection en cours d'un bouton actionné dans MacroButtons
	launcher      Launcher                  // ouvre les applications du PC ; fixé avant Run
	media         MediaKeys                 // presse les touches multimédia du PC ; fixé avant Run
	monitor       SystemMonitor             // mesure la charge du PC ; fixé avant Run
	lastSystem    time.Time                 // dernière mesure envoyée aux interfaces
	appMixer      AppMixer                  // règle le volume des applications du PC ; fixé avant Run
	autostart     Autostart                 // lancement à l'ouverture de session ; fixé avant Run
	dropped       []string                  // réglages que ce Voicemeeter n'a pas voulu lire, à la connexion
	player        NowPlaying                // lit le morceau en cours sur le PC ; fixé avant Run
	track         Track                     // dernier morceau diffusé
	picture       []byte                    // sa vignette
	trackAt       time.Time                 // quand il a été lu : sa position date de là
	wantedPlayer  string                    // lecteur choisi sur la tablette ; vide : celui que Windows met en avant
	images        *ImageStore               // images des boutons
	muteHolds     map[int]muteHold          // coupures tenues par un bouton « tousser », par identifiant de bouton
	appsOpen      map[string]bool           // applications guettées pour les boutons conditionnels : ouvertes ou non
	trackPoke     chan struct{}             // une touche multimédia vient de partir : relire le lecteur de près
	stepTargets   map[ChannelRef]stepTarget // niveau visé par le dernier cran de chaque voie
	appVolumesNew bool                      // des volumes d'application retenus attendent d'être écrits sur le disque
	lights        Lights                    // pont des lumières de la maison ; fixé avant Run
	lightsState   LightsState               // dernier état des lumières diffusé
	lightsPoke    chan struct{}             // une commande vient de partir : relire les lumières
	lightsQuiet   time.Time                 // jusque-là, le pont n'a pas encore pris en compte la dernière commande
	micMuted      *bool                     // dernier état du micro montré par la lampe témoin ; nil : pas encore lu
	micShow       bool                      // le témoin vient d'être choisi : poser sa couleur sans attendre une bascule
}

// stepTarget est le niveau qu'un bouton « un cran » vient de donner à une voie.
type stepTarget struct {
	gain float64
	at   time.Time
}

// Voicemeeter met un instant à redire un niveau qu'on vient de lui donner : pendant ce
// temps, un nouveau cran part du niveau visé par le précédent, pas d'une relecture en retard.
const stepMemory = 500 * time.Millisecond

// muteHold est une coupure qui dure le temps d'un appui : quand la lever, et comment
// remettre les voies telles qu'elles étaient.
type muteHold struct {
	deadline time.Time
	release  string // script de retour à l'état d'avant l'appui
}

func NewHub(remote Remote, store ConfigStore) (*Hub, error) {
	config, err := store.Load()
	if err != nil {
		return nil, err
	}
	return &Hub{
		remote:      remote,
		store:       store,
		config:      config,
		tasks:       make(chan task),
		join:        make(chan subscriber),
		leave:       make(chan subscriber),
		done:        make(chan struct{}),
		subscribers: map[subscriber]struct{}{},
		trackPoke:   make(chan struct{}, 1),
		lightsPoke:  make(chan struct{}, 1),
		lights:      noLights{},
		lightsState: LightsState{Targets: []LightTarget{}, Scenes: []LightScene{}},

		launcher:      noLauncher{},
		media:         noMediaKeys{},
		monitor:       noMonitor{},
		appMixer:      noAppMixer{},
		autostart:     noAutostart{},
		player:        noPlayer{},
		images:        newImageStore(store.directory()),
		muteHolds:     map[int]muteHold{},
		macroOn:       map[int]bool{},
		macroReleases: map[int]time.Time{},
	}, nil
}

// Run tourne jusqu'à l'annulation du contexte.
func (h *Hub) Run(ctx context.Context) {
	runtime.LockOSThread()
	defer runtime.UnlockOSThread()
	defer close(h.done)
	defer h.logout()
	defer h.releaseMacros(time.Time{}) // aucun bouton ne reste enfoncé à l'arrêt

	ticker := time.NewTicker(pollInterval)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case request := <-h.tasks:
			request.reply <- request.run()
		case sub := <-h.join:
			h.subscribers[sub] = struct{}{}
			h.refresh = true
			h.send(sub, event("playing", h.trackNow())) // le morceau en cours, sans attendre qu'il change
			h.send(sub, event("lights", h.lightsState))
			h.pokeLights() // personne ne regardait : l'état des lumières a pu vieillir
			if !h.connected {
				h.lastAttempt = time.Time{} // nouvelle interface : tenter la connexion tout de suite
				h.send(sub, event("state", State{}))
			}
		case sub := <-h.leave:
			h.drop(sub)
		case now := <-ticker.C:
			h.tick(now)
		}
	}
}

// Subscribe ouvre un flux d'événements déjà mis en forme pour Server-Sent Events.
// Le canal est fermé si l'interface ne suit plus ou si le serveur s'arrête.
func (h *Hub) Subscribe() (<-chan []byte, func()) {
	sub := make(subscriber, subscriberBuffer)
	select {
	case h.join <- sub:
	case <-h.done:
		close(sub)
	}
	return sub, func() {
		select {
		case h.leave <- sub:
		case <-h.done:
		}
	}
}

// do exécute une action dans la goroutine du hub et attend son résultat.
func (h *Hub) do(ctx context.Context, run func() error) error {
	request := task{run: run, reply: make(chan error, 1)}
	select {
	case h.tasks <- request:
		return <-request.reply
	case <-ctx.Done():
		return ctx.Err()
	case <-h.done:
		return errStopped
	}
}

// Apply transmet un réglage à Voicemeeter.
func (h *Hub) Apply(ctx context.Context, command Command) error {
	return h.do(ctx, func() error {
		if !h.connected {
			return ErrNoServer
		}
		script, err := command.script(h.layout)
		if err != nil {
			return invalid(err)
		}
		return h.run(script)
	})
}

// SetHidden choisit les voies masquées dans l'interface.
func (h *Hub) SetHidden(ctx context.Context, strips, buses []int) error {
	return h.do(ctx, func() error {
		hiddenStrips, err := normalizeHidden(strips)
		if err != nil {
			return invalid(err)
		}
		hiddenBuses, err := normalizeHidden(buses)
		if err != nil {
			return invalid(err)
		}
		updated := h.config
		updated.HiddenStrips, updated.HiddenBuses = hiddenStrips, hiddenBuses
		return h.saveConfig(updated)
	})
}

// SetOrder enregistre l'ordre d'affichage des entrées ("strip") ou des sorties ("bus").
func (h *Hub) SetOrder(ctx context.Context, target string, order []int) error {
	return h.do(ctx, func() error {
		normalized, err := normalizeOrder(order)
		if err != nil {
			return invalid(err)
		}
		updated := h.config
		switch target {
		case "strip":
			updated.StripOrder = normalized
		case "bus":
			updated.BusOrder = normalized
		default:
			return invalid(fmt.Errorf("cible inconnue : %q", target))
		}
		return h.saveConfig(updated)
	})
}

// SetColor donne une couleur à une voie, ou la retire (couleur vide).
func (h *Hub) SetColor(ctx context.Context, target string, index int, color string) error {
	return h.do(ctx, func() error {
		updated := h.config
		var err error
		switch target {
		case "strip":
			updated.StripColors, err = withColor(h.config.StripColors, index, color)
		case "bus":
			updated.BusColors, err = withColor(h.config.BusColors, index, color)
		default:
			err = fmt.Errorf("cible inconnue : %q", target)
		}
		if err != nil {
			return invalid(err)
		}
		return h.saveConfig(updated)
	})
}

// SaveMacro crée un bouton macro (identifiant nul) ou modifie celui qui porte cet
// identifiant. Le serveur attribue les identifiants.
func (h *Hub) SaveMacro(ctx context.Context, macro Macro) error {
	// Un nouveau bouton glissé du tiroir sur la grille arrive avec la place qu'on lui a choisie.
	wanted := macro.Cell
	return h.do(ctx, func() error {
		macro, err := normalizeMacro(macro)
		if err == nil {
			macro, err = h.config.withMacroPage(macro)
		}
		if err == nil {
			err = h.config.checkLongPress(macro)
		}
		if err == nil {
			err = h.config.checkFolder(macro)
		}
		if err == nil {
			err = h.config.checkShowIf(macro)
		}
		if _, known := h.images.Get(macro.Image); err == nil && macro.Image != "" && !known {
			err = errors.New("image inconnue : envoie-la de nouveau")
		}
		if err != nil {
			return invalid(err)
		}
		updated := h.config
		updated.Macros = slices.Clone(h.config.Macros)
		switch position := updated.macroPosition(macro.ID); {
		case macro.ID == 0 && len(updated.Macros) >= maxMacros:
			return invalid(fmt.Errorf("%d boutons macro au plus", maxMacros))
		case macro.ID == 0:
			for _, existing := range updated.Macros {
				macro.ID = max(macro.ID, existing.ID)
			}
			macro.ID++
			if wanted != (MacroCell{}) && !wanted.fits() {
				return invalid(errors.New("case hors de la grille"))
			}
			// Une place prise entre-temps : le bouton retourne au placement automatique.
			if updated.cellFree(updated.macroPage(macro), wanted, macro.Items...) {
				macro.Cell = wanted
			}
			updated.Macros = append(updated.Macros, macro)
		case position < 0:
			return invalid(fmt.Errorf("bouton macro inconnu : %d", macro.ID))
		default:
			// Le bouton change peut-être de numéro : l'ancien ne doit pas rester enfoncé.
			h.releaseDeclared(updated.Macros[position])
			// Modifier un bouton ne le déplace pas, sauf s'il change de page : sa place
			// d'avant n'y vaut plus.
			if updated.macroPage(updated.Macros[position]) == updated.macroPage(macro) {
				macro.Cell = updated.Macros[position].Cell
			}
			updated.Macros[position] = macro
		}
		return h.saveMacros(updated)
	})
}

// DeleteMacro retire un bouton macro de la télécommande.
func (h *Hub) DeleteMacro(ctx context.Context, id int) error {
	return h.do(ctx, func() error {
		position := h.config.macroPosition(id)
		if position < 0 {
			return invalid(fmt.Errorf("bouton macro inconnu : %d", id))
		}
		h.releaseDeclared(h.config.Macros[position])
		updated := h.config
		updated.Macros = slices.Delete(slices.Clone(h.config.Macros), position, position+1)
		// Un appui long qui visait ce bouton n'a plus rien à déclencher.
		for i := range updated.Macros {
			if updated.Macros[i].LongPress == id {
				updated.Macros[i].LongPress = 0
			}
		}
		updated.dropFromFolders(id)
		return h.saveMacros(updated)
	})
}

// OrderMacros range les boutons macro dans l'ordre donné, qui doit les citer tous une fois.
func (h *Hub) OrderMacros(ctx context.Context, order []int) error {
	return h.do(ctx, func() error {
		if len(order) != len(h.config.Macros) {
			return invalid(errors.New("l'ordre doit citer chaque bouton une fois"))
		}
		ordered := make([]Macro, 0, len(order))
		seen := map[int]bool{}
		for _, id := range order {
			position := h.config.macroPosition(id)
			if position < 0 || seen[id] {
				return invalid(fmt.Errorf("bouton macro inconnu ou répété : %d", id))
			}
			seen[id] = true
			ordered = append(ordered, h.config.Macros[position])
		}
		updated := h.config
		updated.Macros = ordered
		return h.saveConfig(updated)
	})
}

// ArrangeMacros range les boutons sur la grille du pavé. La liste remplace tout le
// rangement : un bouton qu'elle ne cite pas retourne au placement automatique, et une
// liste vide remet donc tout le pavé en ordre automatique.
func (h *Hub) ArrangeMacros(ctx context.Context, page string, placements []MacroPlacement) error {
	return h.do(ctx, func() error {
		// Le rangement vaut pour une page : les boutons des autres pages gardent leur place.
		if page == "" && len(h.config.MacroPages) > 0 {
			page = h.config.MacroPages[0]
		} else if page != "" {
			position := h.config.pageIndex(page)
			if position < 0 {
				return invalid(fmt.Errorf("page inconnue : %q", page))
			}
			page = h.config.MacroPages[position]
		}
		cells := map[int]MacroCell{}
		for _, placement := range placements {
			position := h.config.macroPosition(placement.ID)
			if _, repeated := cells[placement.ID]; repeated || position < 0 || h.config.macroPage(h.config.Macros[position]) != page {
				return invalid(fmt.Errorf("bouton macro inconnu, répété ou d'une autre page : %d", placement.ID))
			}
			if !placement.fits() {
				return invalid(fmt.Errorf("case hors de la grille pour le bouton %d", placement.ID))
			}
			cells[placement.ID] = placement.MacroCell
		}
		updated := h.config
		updated.Macros = slices.Clone(h.config.Macros)
		for position, macro := range updated.Macros {
			if updated.macroPage(macro) == page {
				updated.Macros[position].Cell = cells[macro.ID]
			}
		}
		return h.saveConfig(updated)
	})
}

// TriggerMacro actionne un bouton macro déclaré. Dans tous les cas c'est le serveur qui
// relâche, pour qu'une coupure réseau ne laisse jamais un bouton enfoncé :
//   - impulsion : enfoncé, puis relâché après macroPulseTime ;
//   - maintenu : enfoncé tant que l'interface renouvelle sa demande, relâché dès qu'elle
//     le demande ou qu'elle se tait pendant macroHoldTimeout ;
//   - deux positions : prend l'état demandé.
func (h *Hub) TriggerMacro(ctx context.Context, id int, on bool) error {
	var app, media, playback string // à ouvrir ou presser une fois sorti de la boucle du mixeur
	var lamp, glow *Macro           // lumière à commander ou scène à rappeler, de même
	err := h.do(ctx, func() error {
		position := h.config.macroPosition(id)
		if position < 0 {
			return invalid(fmt.Errorf("bouton macro inconnu : %d", id))
		}
		macro := h.config.Macros[position]
		// Les lumières ne passent pas par Voicemeeter : elles répondent même quand il est fermé.
		switch macro.Kind {
		case macroKindLight, macroKindDim, macroKindEffect, macroKindFlash:
			lamp = &macro
			return nil
		case macroKindGlow:
			glow = &macro
			return nil
		}
		if !h.connected {
			return ErrNoServer
		}
		switch macro.Kind {
		case macroKindLabel, macroKindFader, macroKindStrip, macroKindFolder, macroKindRest, macroKindMixer, macroKindChoice:
			return invalid(errors.New("cette case n'agit pas par un appui"))
		case macroKindValue:
			// Toucher le morceau en cours fait lecture ou pause ; les autres cases ne font que montrer.
			if macro.Value != valuePlaying {
				return invalid(errors.New("cette case n'agit pas par un appui"))
			}
			playback = mediaPlayPause
			return nil
		case macroKindScene:
			scene := h.config.sceneIndex(macro.Scene)
			if scene < 0 {
				return invalid(fmt.Errorf("la scène %q n'existe plus", macro.Scene))
			}
			if err := h.run(h.config.Scenes[scene].script(h.layout)); err != nil {
				return err
			}
			return h.activateScene(macro.Scene)
		case macroKindMute:
			if macro.Mode == macroHold {
				return h.holdMute(macro, on)
			}
			return h.runOnChannels(macro.Channels, "mute", float64(bit(on)))
		case macroKindGain:
			return h.runOnChannels(macro.Channels, "gain", macro.Gain)
		case macroKindStep:
			return h.stepChannels(macro)
		case macroKindRoute:
			if len(macro.Channels) != 1 {
				return invalid(errors.New("ce bouton ne désigne pas un lien"))
			}
			command := Command{Target: "strip", Index: macro.Channels[0].Index, Param: "route", Route: macro.Route, Value: float64(bit(on))}
			script, err := command.script(h.layout)
			if err != nil {
				return invalid(err)
			}
			return h.run(script)
		case macroKindApp:
			app = macro.App
			return nil
		case macroKindMedia:
			media = macro.Media
			return nil
		}
		switch macro.Mode {
		case macroToggle:
			return h.run(macroScript(macro.Index, on))
		case macroHold:
			if !on {
				h.releaseMacro(macro.Index)
				return nil
			}
			return h.pressMacro(macro.Index, macroHoldTimeout)
		default:
			return h.pressMacro(macro.Index, macroPulseTime)
		}
	})
	if err != nil {
		return err
	}
	// Windows peut mettre un moment à lancer une application : le mixeur n'attend pas.
	switch {
	case app != "":
		err = h.launcher.Launch(app)
	case media != "":
		err = h.pressMedia(media)
	case playback != "":
		return h.CommandPlayer(ctx, playback)
	case lamp != nil:
		return h.SetLight(ctx, lamp.Light, lightChangeOf(*lamp, on))
	case glow != nil:
		return h.RecallLightScene(ctx, glow.Glow, SceneRecall{Lively: glow.Lively, Brightness: glow.Level, Fade: fadeOf(*glow)})
	}
	if err != nil {
		return invalid(err)
	}
	return nil
}

// holdMute tient une coupure le temps d'un appui : un bouton « tousser » coupe ses voies
// tant que le doigt reste posé, un bouton « parler » (Invert) les rétablit. Au
// relâchement, seules les voies que l'appui a changées reviennent en arrière : une voie
// déjà coupée avant de tousser le reste. Comme pour un bouton maintenu de MacroButtons,
// l'interface renouvelle sa demande, et le serveur relâche seul si elle se tait.
func (h *Hub) holdMute(macro Macro, on bool) error {
	if !on {
		h.releaseMute(macro.ID)
		return nil
	}
	deadline := time.Now().Add(macroHoldTimeout)
	if held, already := h.muteHolds[macro.ID]; already {
		held.deadline = deadline
		h.muteHolds[macro.ID] = held
		return nil
	}
	wanted := bit(!macro.Invert)
	var press, release strings.Builder
	found := false
	for _, channel := range macro.Channels {
		prefix, exists := h.layout.channelPrefix(channel)
		if !exists {
			continue
		}
		found = true
		current, err := h.remote.Float(prefix + ".Mute")
		if err != nil {
			return h.failed(err)
		}
		if bit(current != 0) == wanted {
			continue
		}
		fmt.Fprintf(&press, "%s.Mute=%d;", prefix, wanted)
		fmt.Fprintf(&release, "%s.Mute=%d;", prefix, 1-wanted)
	}
	if !found {
		return invalid(errors.New("aucune de ces voies n'existe dans cette édition de Voicemeeter"))
	}
	if press.Len() > 0 {
		if err := h.run(press.String()); err != nil {
			return err
		}
	}
	h.muteHolds[macro.ID] = muteHold{deadline: deadline, release: release.String()}
	h.refresh = true
	return nil
}

// releaseMute lève tout de suite la coupure que tient un bouton.
func (h *Hub) releaseMute(id int) {
	held, holding := h.muteHolds[id]
	if !holding {
		return
	}
	delete(h.muteHolds, id)
	h.refresh = true
	if h.connected && held.release != "" {
		_ = h.run(held.release)
	}
}

// SetName renomme une voie dans Voicemeeter et lui donne un émoji, gardé par Régie. Un
// nom vide rend à la voie son nom d'origine.
func (h *Hub) SetName(ctx context.Context, target string, index int, label, icon string) error {
	return h.do(ctx, func() error {
		if !h.connected {
			return ErrNoServer
		}
		prefix, exists := h.layout.channelPrefix(ChannelRef{Target: target, Index: index})
		if !exists {
			return invalid(fmt.Errorf("voie inconnue : %s %d", target, index))
		}
		label, err := normalizeChannelLabel(label)
		if err != nil {
			return invalid(err)
		}
		updated := h.config
		if target == "strip" {
			updated.StripIcons, err = withIcon(h.config.StripIcons, index, icon)
		} else {
			updated.BusIcons, err = withIcon(h.config.BusIcons, index, icon)
		}
		if err != nil {
			return invalid(err)
		}
		if err := h.remote.SetString(prefix+".Label", label); err != nil {
			return h.failed(err)
		}
		return h.saveConfig(updated)
	})
}

// TestMacro envoie une impulsion à un bouton de MacroButtons, déclaré ou non : de quoi
// vérifier un numéro avant d'enregistrer le bouton.
func (h *Hub) TestMacro(ctx context.Context, button int) error {
	return h.do(ctx, func() error {
		if button < 0 || button > maxMacroIndex {
			return invalid(fmt.Errorf("numéro de bouton hors limites : %d", button))
		}
		if !h.connected {
			return ErrNoServer
		}
		return h.pressMacro(button, macroPulseTime)
	})
}

// runOnChannels applique un même réglage à plusieurs voies. Celles que l'édition de
// Voicemeeter en cours ne possède pas sont ignorées.
func (h *Hub) runOnChannels(channels []ChannelRef, param string, value float64) error {
	var script strings.Builder
	for _, channel := range channels {
		command := Command{Target: channel.Target, Index: channel.Index, Param: param, Value: value}
		if instruction, err := command.script(h.layout); err == nil {
			script.WriteString(instruction)
		}
	}
	if script.Len() == 0 {
		return invalid(errors.New("aucune de ces voies n'existe dans cette édition de Voicemeeter"))
	}
	return h.run(script.String())
}

// stepChannels monte ou baisse d'un cran chacune des voies d'un bouton « un cran », dans
// les limites du fader.
func (h *Hub) stepChannels(macro Macro) error {
	var script strings.Builder
	now := time.Now()
	if h.stepTargets == nil {
		h.stepTargets = map[ChannelRef]stepTarget{}
	}
	for _, channel := range macro.Channels {
		prefix, exists := h.layout.channelPrefix(channel)
		if !exists {
			continue
		}
		last, stepped := h.stepTargets[channel]
		gain := last.gain
		if !stepped || now.Sub(last.at) > stepMemory {
			current, err := h.remote.Float(prefix + ".Gain")
			if err != nil {
				return h.failed(err)
			}
			gain = float64(current)
		}
		gain = roundTenth(min(GainMax, max(GainMin, gain+macro.Step)))
		h.stepTargets[channel] = stepTarget{gain: gain, at: now}
		fmt.Fprintf(&script, "%s.Gain=%.1f;", prefix, gain)
	}
	if script.Len() == 0 {
		return invalid(errors.New("aucune de ces voies n'existe dans cette édition de Voicemeeter"))
	}
	return h.run(script.String())
}

// releaseDeclared relâche le bouton de MacroButtons que pilote un bouton déclaré.
func (h *Hub) releaseDeclared(macro Macro) {
	if macro.Kind == macroKindButton {
		h.releaseMacro(macro.Index)
	}
	h.releaseMute(macro.ID)
}

// macroLearning suit la recherche du numéro d'un bouton : on retient l'état de tous
// les boutons de MacroButtons, puis on guette le premier qui en change.
type macroLearning struct {
	baseline [maxMacroIndex + 1]bool
	deadline time.Time
	found    chan int // reçoit le numéro détecté, ou -1 si rien n'a bougé à temps
}

// LearnMacro attend qu'un bouton soit actionné dans MacroButtons et rend son numéro,
// ou -1 si rien n'a bougé avant macroLearnTimeout.
func (h *Hub) LearnMacro(ctx context.Context) (int, error) {
	session := &macroLearning{found: make(chan int, 1)}
	err := h.do(ctx, func() error {
		if !h.connected {
			return ErrNoServer
		}
		h.stopLearning(-1) // une seule recherche à la fois : la plus récente l'emporte
		if _, err := h.remote.MacroDirty(); err != nil {
			return fmt.Errorf("MacroButtons ne répond pas : %w", err)
		}
		for button := range session.baseline {
			session.baseline[button], _ = h.remote.MacroStatus(button)
		}
		session.deadline = time.Now().Add(macroLearnTimeout)
		// La lecture ci-dessus a consommé le signal de changement : on relit tout au
		// prochain tour pour ne pas rater l'état d'un bouton déclaré.
		h.learning, h.refresh = session, true
		return nil
	})
	if err != nil {
		return -1, err
	}
	select {
	case button := <-session.found:
		return button, nil
	case <-ctx.Done():
		return -1, ctx.Err() // la recherche s'éteindra d'elle-même à son échéance
	}
}

// stopLearning clôt la recherche en cours, s'il y en a une, avec ce résultat.
func (h *Hub) stopLearning(button int) {
	if h.learning != nil {
		h.learning.found <- button
		h.learning = nil
	}
}

// learn cherche le premier bouton de MacroButtons dont l'état a changé.
func (h *Hub) learn() {
	for button, before := range h.learning.baseline {
		if on, err := h.remote.MacroStatus(button); err == nil && on != before {
			h.stopLearning(button)
			return
		}
	}
}

// pressMacro enfonce un bouton (s'il ne l'est pas déjà de notre fait) et note quand le
// relâcher. Rappelée pour un bouton déjà enfoncé, elle repousse seulement l'échéance.
func (h *Hub) pressMacro(button int, duration time.Duration) error {
	if _, held := h.macroReleases[button]; !held {
		if err := h.run(macroScript(button, true)); err != nil {
			return err
		}
	}
	h.macroReleases[button] = time.Now().Add(duration)
	return nil
}

// releaseMacro relâche tout de suite un bouton que le serveur tient enfoncé.
func (h *Hub) releaseMacro(button int) {
	if _, held := h.macroReleases[button]; !held {
		return
	}
	delete(h.macroReleases, button)
	if h.connected {
		_ = h.run(macroScript(button, false))
	}
}

// releaseMacros relâche les boutons tenus enfoncés arrivés à échéance (tous si now est nul).
func (h *Hub) releaseMacros(now time.Time) {
	for button, deadline := range h.macroReleases {
		if !now.IsZero() && now.Before(deadline) {
			continue
		}
		delete(h.macroReleases, button)
		if h.connected {
			_ = h.run(macroScript(button, false))
		}
	}
	for id, held := range h.muteHolds {
		if now.IsZero() || !now.Before(held.deadline) {
			h.releaseMute(id)
		}
	}
}

// pollMacros relit l'état des boutons macro quand MacroButtons signale un changement.
// Une erreur ici ne coupe pas la télécommande : MacroButtons peut ne pas être lancé.
func (h *Hub) pollMacros() bool {
	if len(h.config.Macros) == 0 && h.learning == nil {
		return false
	}
	dirty, err := h.remote.MacroDirty()
	if err != nil {
		if !h.macroFailed {
			h.macroFailed = true
			log.Printf("lecture des boutons macro : %v", err)
		}
		return false
	}
	h.macroFailed = false
	if !dirty && !h.refresh {
		return false
	}
	if h.learning != nil {
		h.learn()
	}
	changed := false
	for _, macro := range h.config.Macros {
		if macro.Kind != macroKindButton {
			continue // l'état d'un bouton d'action se lit dans le mixeur, pas dans MacroButtons
		}
		on, err := h.remote.MacroStatus(macro.Index)
		if err == nil && on != h.macroOn[macro.Index] {
			h.macroOn[macro.Index] = on
			changed = true
		}
	}
	return changed
}

// SaveScene mémorise l'état courant sous un nom ; un nom existant est remplacé.
func (h *Hub) SaveScene(ctx context.Context, name string) error {
	return h.do(ctx, func() error {
		name, err := normalizeName(name)
		if err != nil {
			return invalid(err)
		}
		if !h.connected {
			return ErrNoServer
		}
		state, err := readState(h.remote, h.layout)
		if err != nil {
			return h.failed(err)
		}
		updated := h.config
		updated.Scenes = slices.Clone(h.config.Scenes)
		scene := sceneFromState(name, state)
		if index := updated.sceneIndex(name); index >= 0 {
			updated.Scenes[index] = scene
		} else if len(updated.Scenes) >= maxScenes {
			return invalid(fmt.Errorf("%d scènes au plus", maxScenes))
		} else {
			updated.Scenes = append(updated.Scenes, scene)
		}
		// L'état du mixeur est celui de la scène : c'est elle qui est active.
		updated.ActiveScene = name
		return h.saveConfig(updated)
	})
}

// ApplyScene rappelle une scène.
func (h *Hub) ApplyScene(ctx context.Context, name string) error {
	return h.do(ctx, func() error {
		index := h.config.sceneIndex(name)
		if index < 0 {
			return invalid(fmt.Errorf("scène inconnue : %q", name))
		}
		if !h.connected {
			return ErrNoServer
		}
		if err := h.run(h.config.Scenes[index].script(h.layout)); err != nil {
			return err
		}
		return h.activateScene(name)
	})
}

// DeleteScene supprime une scène.
func (h *Hub) DeleteScene(ctx context.Context, name string) error {
	return h.do(ctx, func() error {
		index := h.config.sceneIndex(name)
		if index < 0 {
			return invalid(fmt.Errorf("scène inconnue : %q", name))
		}
		updated := h.config
		updated.Scenes = slices.Delete(slices.Clone(h.config.Scenes), index, index+1)
		updated.Macros = slices.Clone(h.config.Macros)
		updated.forgetScene(name)
		return h.saveConfig(updated)
	})
}

// RenameScene renomme une scène. Les boutons qui la rappellent, ou qui n'apparaissent
// qu'avec elle, la suivent sous son nouveau nom.
func (h *Hub) RenameScene(ctx context.Context, name, to string) error {
	return h.do(ctx, func() error {
		to, err := normalizeName(to)
		if err != nil {
			return invalid(err)
		}
		index := h.config.sceneIndex(name)
		if index < 0 {
			return invalid(fmt.Errorf("scène inconnue : %q", name))
		}
		if to == name {
			return nil
		}
		if h.config.sceneIndex(to) >= 0 {
			return invalid(fmt.Errorf("une scène s'appelle déjà %q", to))
		}
		updated := h.config
		updated.Scenes = slices.Clone(h.config.Scenes)
		updated.Scenes[index].Name = to
		updated.Macros = slices.Clone(h.config.Macros)
		updated.renameScene(name, to)
		return h.saveConfig(updated)
	})
}

// RestartEngine redémarre le moteur audio de Voicemeeter (utile quand un périphérique décroche).
func (h *Hub) RestartEngine(ctx context.Context) error {
	return h.do(ctx, func() error {
		if !h.connected {
			return ErrNoServer
		}
		return h.run(restartEngineScript)
	})
}

func invalid(err error) error {
	return fmt.Errorf("%w : %v", ErrInvalidCommand, err)
}

// saveMacros enregistre une configuration dont les boutons ont changé, puis jette les
// images qu'aucun bouton n'utilise plus.
func (h *Hub) saveMacros(updated Config) error {
	if err := h.saveConfig(updated); err != nil {
		return err
	}
	h.images.Keep(updated.usedImages())
	return nil
}

// saveConfig n'adopte la nouvelle configuration qu'une fois écrite sur le disque.
func (h *Hub) saveConfig(updated Config) error {
	if err := h.store.Save(updated); err != nil {
		return fmt.Errorf("enregistrement de la configuration : %w", err)
	}
	h.config, h.refresh = updated, true
	return nil
}

func (h *Hub) run(script string) error {
	if err := h.remote.Run(script); err != nil {
		return h.failed(err)
	}
	h.refresh = true
	return nil
}

// failed note la perte de Voicemeeter quand c'est la cause de l'erreur.
func (h *Hub) failed(err error) error {
	if errors.Is(err, ErrNoServer) {
		h.disconnect(err)
	}
	return err
}

func (h *Hub) tick(now time.Time) {
	h.releaseMacros(now)
	if h.learning != nil && now.After(h.learning.deadline) {
		h.stopLearning(-1)
	}
	if len(h.subscribers) == 0 {
		return // personne ne regarde : aucun appel, aucune charge processeur
	}
	if now.Sub(h.lastPing) >= pingInterval {
		h.lastPing = now
		h.broadcast([]byte(": ping\n\n"))
	}
	// La charge du PC se dit même quand Voicemeeter est arrêté.
	if now.Sub(h.lastSystem) >= systemInterval {
		h.lastSystem = now
		if usage, measured := h.monitor.Usage(); measured {
			h.broadcast(event("system", usage))
		}
	}
	if !h.connected {
		if now.Sub(h.lastAttempt) >= retryInterval {
			h.lastAttempt = now
			h.connect()
		}
		return
	}
	if err := h.publish(); err != nil {
		h.disconnect(err)
	}
}

func (h *Hub) connect() {
	h.logout()
	if err := h.remote.Login(); err != nil {
		log.Printf("connexion à Voicemeeter : %v", err)
		return
	}
	h.loggedIn = true
	kind, err := h.remote.Kind()
	if err != nil {
		return // Voicemeeter pas encore lancé : nouvelle tentative plus tard
	}
	layout, known := layouts[kind]
	if !known {
		log.Printf("édition de Voicemeeter inconnue : %d", kind)
		return
	}
	layout, unreadable := layout.readable(h.remote)
	if len(unreadable) > 0 {
		log.Printf("réglages illisibles sur ce Voicemeeter, laissés de côté : %s", strings.Join(unreadable, ", "))
	}
	h.layout, h.dropped, h.connected, h.refresh = layout, unreadable, true, true
	log.Printf("connecté à %s", layout.Name)
}

func (h *Hub) disconnect(cause error) {
	log.Printf("connexion à Voicemeeter perdue : %v", cause)
	h.connected = false
	h.broadcast(event("state", State{}))
}

func (h *Hub) logout() {
	if h.loggedIn {
		h.remote.Logout()
		h.loggedIn = false
	}
}

func (h *Hub) publish() error {
	dirty, err := h.remote.Dirty()
	if err != nil {
		return err
	}
	if macrosChanged := h.pollMacros(); dirty || h.refresh || macrosChanged {
		state, err := readState(h.remote, h.layout)
		if err != nil {
			return err
		}
		h.decorate(&state)
		h.followMic(state)
		h.refresh = false
		h.broadcast(event("state", state))
	}
	levels, err := readLevels(h.remote, h.layout)
	if err != nil {
		return err
	}
	h.broadcast(event("levels", levels))
	return nil
}

// routed dit si le lien d'une entrée vers une sortie est ouvert : c'est l'état « allumé »
// d'un bouton de lien.
func routed(state State, strip int, route string) bool {
	position := slices.Index(state.Routes, route)
	return position >= 0 && strip < len(state.Strips) && position < len(state.Strips[strip].Routes) && state.Strips[strip].Routes[position]
}

// allMuted dit si toutes ces voies sont coupées (celles que l'édition en cours ne possède
// pas ne comptent pas) : c'est l'état « allumé » d'un bouton de coupure.
func allMuted(state State, channels []ChannelRef) bool {
	found := false
	for _, channel := range channels {
		bank := state.Strips
		if channel.Target == "bus" {
			bank = state.Buses
		}
		if channel.Index >= len(bank) {
			continue
		}
		if !bank[channel.Index].Mute {
			return false
		}
		found = true
	}
	return found
}

// decorate ajoute à l'état de Voicemeeter ce qui vient de la configuration.
func (h *Hub) decorate(state *State) {
	state.Version = version
	state.Scenes = h.config.sceneNames()
	state.Presets = h.presetInfos()
	state.MacroPages = append([]string{}, h.config.MacroPages...) // jamais nul : l'interface attend une liste
	state.MacroPalettes = map[string]string{}
	maps.Copy(state.MacroPalettes, h.config.MacroPalettes)
	state.ActiveScene = h.config.ActiveScene
	state.MicLight = h.config.MicLight
	state.Macros = make([]MacroState, len(h.config.Macros))
	for i, macro := range h.config.Macros {
		state.Macros[i] = MacroState{Macro: macro, On: h.macroOn[macro.Index], Dormant: h.dormant(macro)}
		switch macro.Kind {
		case macroKindMute:
			state.Macros[i].On = allMuted(*state, macro.Channels)
			if macro.Mode == macroHold {
				_, state.Macros[i].On = h.muteHolds[macro.ID]
			}
		case macroKindRoute:
			state.Macros[i].On = len(macro.Channels) == 1 && routed(*state, macro.Channels[0].Index, macro.Route)
		case macroKindLight:
			// Un bouton qui ne fait qu'allumer, ou qu'éteindre, ne s'allume pas lui-même.
			state.Macros[i].On = macro.LightMode == "" && h.lightOn(macro.Light)
		case macroKindEffect:
			lamp := h.lightNow(macro.Light)
			state.Macros[i].On = lamp.On && lamp.Effect == macro.Effect
		case macroKindDim, macroKindFlash:
			state.Macros[i].On = false
		case macroKindScene, macroKindGain, macroKindStep, macroKindApp, macroKindMedia, macroKindLabel, macroKindValue, macroKindFader, macroKindStrip, macroKindFolder, macroKindRest, macroKindMixer, macroKindChoice, macroKindGlow:
			state.Macros[i].On = false
		}
	}
	state.StripOrder = completeOrder(h.config.StripOrder, len(state.Strips))
	state.BusOrder = completeOrder(h.config.BusOrder, len(state.Buses))
	for i := range state.Strips {
		state.Strips[i].Hidden = slices.Contains(h.config.HiddenStrips, i)
		state.Strips[i].Color = h.config.StripColors[i]
		state.Strips[i].Icon = h.config.StripIcons[i]
	}
	for i := range state.Buses {
		state.Buses[i].Hidden = slices.Contains(h.config.HiddenBuses, i)
		state.Buses[i].Color = h.config.BusColors[i]
		state.Buses[i].Icon = h.config.BusIcons[i]
	}
}

func (h *Hub) broadcast(message []byte) {
	for sub := range h.subscribers {
		h.send(sub, message)
	}
}

// send n'attend jamais : une interface qui ne suit plus est déconnectée et se
// reconnectera d'elle-même avec un état à jour.
func (h *Hub) send(sub subscriber, message []byte) {
	select {
	case sub <- message:
	default:
		h.drop(sub)
	}
}

func (h *Hub) drop(sub subscriber) {
	if _, present := h.subscribers[sub]; present {
		delete(h.subscribers, sub)
		close(sub)
	}
}

func event(name string, payload any) []byte {
	data, err := json.Marshal(payload)
	if err != nil {
		panic(err) // types internes uniquement : une erreur ici est un bug
	}
	return fmt.Appendf(nil, "event: %s\ndata: %s\n\n", name, data)
}
