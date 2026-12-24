package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"runtime"
	"slices"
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
	macroPulse          = 120 * time.Millisecond // durée d'appui d'un bouton macro à impulsion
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

	macroOn       map[int]bool      // état lu dans MacroButtons, par numéro de bouton
	macroReleases map[int]time.Time // boutons à impulsion à relâcher, avec l'échéance
	macroFailed   bool              // l'erreur de lecture a déjà été journalisée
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

// SaveMacro déclare un bouton macro, ou remplace celui qui porte le même numéro.
func (h *Hub) SaveMacro(ctx context.Context, macro Macro) error {
	return h.do(ctx, func() error {
		label, err := normalizeName(macro.Label)
		if err != nil {
			return invalid(err)
		}
		if macro.Index < 0 || macro.Index > maxMacroIndex {
			return invalid(fmt.Errorf("numéro de bouton hors limites : %d", macro.Index))
		}
		macro.Label = label
		updated := h.config
		updated.Macros = slices.Clone(h.config.Macros)
		if position := updated.macroIndex(macro.Index); position >= 0 {
			updated.Macros[position] = macro
		} else if len(updated.Macros) >= maxMacros {
			return invalid(fmt.Errorf("%d boutons macro au plus", maxMacros))
		} else {
			updated.Macros = append(updated.Macros, macro)
		}
		return h.saveConfig(updated)
	})
}

// DeleteMacro retire un bouton macro de la télécommande.
func (h *Hub) DeleteMacro(ctx context.Context, button int) error {
	return h.do(ctx, func() error {
		position := h.config.macroIndex(button)
		if position < 0 {
			return invalid(fmt.Errorf("bouton macro inconnu : %d", button))
		}
		updated := h.config
		updated.Macros = slices.Delete(slices.Clone(h.config.Macros), position, position+1)
		return h.saveConfig(updated)
	})
}

// TriggerMacro actionne un bouton macro déclaré. Un bouton à deux positions prend
// l'état demandé ; un bouton à impulsion est enfoncé puis relâché par le serveur
// lui-même, pour qu'une coupure réseau ne le laisse jamais enfoncé.
func (h *Hub) TriggerMacro(ctx context.Context, button int, on bool) error {
	return h.do(ctx, func() error {
		position := h.config.macroIndex(button)
		if position < 0 {
			return invalid(fmt.Errorf("bouton macro inconnu : %d", button))
		}
		if !h.connected {
			return ErrNoServer
		}
		if h.config.Macros[position].Toggle {
			return h.run(macroScript(button, on))
		}
		if err := h.run(macroScript(button, true)); err != nil {
			return err
		}
		h.macroReleases[button] = time.Now().Add(macroPulse)
		return nil
	})
}

// releaseMacros relâche les boutons à impulsion arrivés à échéance (tous si now est nul).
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
}

// pollMacros relit l'état des boutons macro quand MacroButtons signale un changement.
// Une erreur ici ne coupe pas la télécommande : MacroButtons peut ne pas être lancé.
func (h *Hub) pollMacros() bool {
	if len(h.config.Macros) == 0 {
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
	changed := false
	for _, macro := range h.config.Macros {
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
		return h.run(h.config.Scenes[index].script(h.layout))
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
	if len(h.subscribers) == 0 {
		return // personne ne regarde : aucun appel, aucune charge processeur
	}
	if now.Sub(h.lastPing) >= pingInterval {
		h.lastPing = now
		h.broadcast([]byte(": ping\n\n"))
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
	h.layout, h.connected, h.refresh = layout, true, true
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

// decorate ajoute à l'état de Voicemeeter ce qui vient de la configuration.
func (h *Hub) decorate(state *State) {
	state.Version = version
	state.Scenes = h.config.sceneNames()
	state.Macros = make([]MacroState, len(h.config.Macros))
	for i, macro := range h.config.Macros {
		state.Macros[i] = MacroState{Macro: macro, On: h.macroOn[macro.Index]}
	}
	state.StripOrder = completeOrder(h.config.StripOrder, len(state.Strips))
	state.BusOrder = completeOrder(h.config.BusOrder, len(state.Buses))
	for i := range state.Strips {
		state.Strips[i].Hidden = slices.Contains(h.config.HiddenStrips, i)
		state.Strips[i].Color = h.config.StripColors[i]
	}
	for i := range state.Buses {
		state.Buses[i].Hidden = slices.Contains(h.config.HiddenBuses, i)
		state.Buses[i].Color = h.config.BusColors[i]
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
