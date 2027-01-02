package main

import (
	"errors"
	"fmt"
	"math"
	"slices"
	"strconv"
)

// ErrNoServer signale que Voicemeeter n'est pas lancé sur le PC.
var ErrNoServer = errors.New("Voicemeeter n'est pas lancé")

// Remote est l'API Voicemeeter Remote, réduite à ce dont le serveur a besoin.
// Toutes les méthodes doivent être appelées depuis le même thread.
type Remote interface {
	Login() error
	Logout()
	Kind() (Kind, error)
	Dirty() (bool, error)
	Float(param string) (float32, error)
	String(param string) (string, error)
	Level(levelType LevelType, channel int) (float32, error)
	Run(script string) error
	// SetString écrit un paramètre de texte (le nom d'une voie, son périphérique).
	SetString(param, value string) error
	// Devices liste les périphériques audio du PC, d'entrée ou de sortie.
	Devices(output bool) ([]Device, error)
	// Missing nomme les fonctions que cette version de Voicemeeter n'a pas.
	Missing() []string
	// MacroDirty et MacroStatus interrogent l'application MacroButtons.
	MacroDirty() (bool, error)
	MacroStatus(button int) (bool, error)
}

// Kind est l'édition de Voicemeeter, telle que la renvoie VBVMR_GetVoicemeeterType.
type Kind int

const (
	KindStandard Kind = 1
	KindBanana   Kind = 2
	KindPotato   Kind = 3
)

// LevelType est le point de mesure demandé à VBVMR_GetLevel.
type LevelType int

const (
	LevelPostFaderInput LevelType = 1
	LevelOutput         LevelType = 3
)

// Groupes de voies, pour que l'interface les sépare visuellement.
const (
	GroupPhysicalStrip = "in"
	GroupVirtualStrip  = "virtual-in"
	GroupPhysicalBus   = "out"
	GroupVirtualBus    = "virtual-out"
)

const (
	GainMin = -60.0
	GainMax = 12.0

	// Les boutons d'envoi et de retour d'effet de Voicemeeter vont de 0 (rien) à 10.
	EffectLevelMax = 10.0

	physicalStripChannels = 2 // voies de niveau par strip physique
	virtualStripChannels  = 8 // voies de niveau par strip virtuel
	busChannels           = 8 // voies de niveau par bus
	silenceDecibels       = -60.0
)

// EffectSpec décrit un effet de Voicemeeter Potato. Chaque entrée matérielle y envoie une
// part de son signal (Strip[i].<Send>), chaque sortie en reprend le résultat
// (Bus[i].<Return>) : l'effet tourne en parallèle du son direct, il ne s'intercale pas.
// Switch est l'interrupteur des effets internes ; FX 1 et FX 2, externes, n'en ont pas.
type EffectSpec struct {
	Key    string
	Send   string
	Return string
	Switch string
}

// Noms tirés de la documentation de l'API (VoicemeeterRemoteAPI.pdf, tableaux Strip, Bus et Fx).
var potatoEffects = []EffectSpec{
	{Key: "reverb", Send: "Reverb", Return: "ReturnReverb", Switch: "Fx.Reverb.On"},
	{Key: "delay", Send: "Delay", Return: "ReturnDelay", Switch: "Fx.Delay.On"},
	{Key: "fx1", Send: "Fx1", Return: "ReturnFx1"},
	{Key: "fx2", Send: "Fx2", Return: "ReturnFx2"},
}

// Layout décrit les strips et les bus d'une édition de Voicemeeter. Routes liste les
// paramètres d'envoi d'un strip vers les bus (Strip[i].A1…), dans l'ordre des bus.
// Effects liste les effets : seules les entrées matérielles ont un bouton d'envoi.
// StripControls et BusControls listent les traitements des voies, RouteGains dit si chaque
// lien a son propre niveau : ces trois-là sont remplis d'après l'édition (controls.go).
type Layout struct {
	Name           string
	PhysicalStrips []string
	VirtualStrips  []string
	PhysicalBuses  []string
	VirtualBuses   []string
	Routes         []string
	Effects        []EffectSpec
	StripControls  []ControlSpec
	BusControls    []ControlSpec
	RouteGains     bool
}

var layouts = map[Kind]Layout{
	KindStandard: {
		Name:           "Voicemeeter",
		PhysicalStrips: []string{"IN 1", "IN 2"}, VirtualStrips: []string{"VAIO"},
		PhysicalBuses: []string{"A"}, VirtualBuses: []string{"B"},
		Routes: []string{"A1", "B1"},
	},
	KindBanana: {
		Name:           "Voicemeeter Banana",
		PhysicalStrips: []string{"IN 1", "IN 2", "IN 3"}, VirtualStrips: []string{"VAIO", "AUX"},
		PhysicalBuses: []string{"A1", "A2", "A3"}, VirtualBuses: []string{"B1", "B2"},
		Routes: []string{"A1", "A2", "A3", "B1", "B2"},
	},
	KindPotato: {
		Name:           "Voicemeeter Potato",
		PhysicalStrips: []string{"IN 1", "IN 2", "IN 3", "IN 4", "IN 5"}, VirtualStrips: []string{"VAIO", "AUX", "VAIO 3"},
		PhysicalBuses: []string{"A1", "A2", "A3", "A4", "A5"}, VirtualBuses: []string{"B1", "B2", "B3"},
		Routes:  []string{"A1", "A2", "A3", "A4", "A5", "B1", "B2", "B3"},
		Effects: potatoEffects,
	},
}

func (l Layout) stripNames() []string { return slices.Concat(l.PhysicalStrips, l.VirtualStrips) }
func (l Layout) busNames() []string   { return slices.Concat(l.PhysicalBuses, l.VirtualBuses) }

// channelPrefix rend le début des paramètres d'une voie (« Strip[2] »), si cette édition
// de Voicemeeter la possède.
func (l Layout) channelPrefix(channel ChannelRef) (string, bool) {
	name, count := "Strip", len(l.stripNames())
	if channel.Target == "bus" {
		name, count = "Bus", len(l.busNames())
	}
	if (channel.Target != "strip" && channel.Target != "bus") || channel.Index < 0 || channel.Index >= count {
		return "", false
	}
	return fmt.Sprintf("%s[%d]", name, channel.Index), true
}

func (l Layout) effect(key string) (EffectSpec, bool) {
	index := slices.IndexFunc(l.Effects, func(effect EffectSpec) bool { return effect.Key == key })
	if index < 0 {
		return EffectSpec{}, false
	}
	return l.Effects[index], true
}

// sendsFrom dit si ce strip possède des boutons d'envoi vers les effets.
func (l Layout) sendsFrom(strip int) bool {
	return len(l.Effects) > 0 && strip < len(l.PhysicalStrips)
}

// readable ne garde que les effets et les traitements que ce Voicemeeter sait lire, et rend
// le nom de ceux qu'il a fallu écarter : un paramètre inconnu ne doit pas faire tomber
// toute la console.
func (l Layout) readable(remote Remote) (Layout, []string) {
	var kept []EffectSpec
	var dropped []string
	for _, effect := range l.Effects {
		params := []string{"Strip[0]." + effect.Send, "Bus[0]." + effect.Return}
		if effect.Switch != "" {
			params = append(params, effect.Switch)
		}
		unreadable := slices.ContainsFunc(params, func(param string) bool {
			_, err := remote.Float(param)
			return err != nil
		})
		if unreadable {
			dropped = append(dropped, effect.Key)
		} else {
			kept = append(kept, effect)
		}
	}
	l.Effects = kept
	var unreadable []string
	l.StripControls, unreadable = readableControls(remote, "strip", l.StripControls, len(l.stripNames()), len(l.PhysicalStrips))
	dropped = append(dropped, unreadable...)
	l.BusControls, unreadable = readableControls(remote, "bus", l.BusControls, len(l.busNames()), len(l.PhysicalBuses))
	dropped = append(dropped, unreadable...)
	if l.RouteGains {
		if _, err := remote.Float(routeGainParam(0, 0)); err != nil {
			l.RouteGains = false
			dropped = append(dropped, "routeGain")
		}
	}
	return l, dropped
}

// Channel est un strip ou un bus tel que l'interface l'affiche. Solo et Routes ne
// concernent que les strips ; Hidden vient de la configuration de la télécommande.
// Sends (entrées matérielles) et Returns (sorties) suivent l'ordre de State.Effects.
// RouteGains, le niveau de chaque lien d'une entrée, suit l'ordre de State.Routes.
// Controls porte les traitements que la voie possède, par clé (voir State.Controls).
type Channel struct {
	Name       string             `json:"name"`
	Label      string             `json:"label"`
	Icon       string             `json:"icon,omitempty"`   // émoji choisi dans la télécommande
	Device     string             `json:"device,omitempty"` // périphérique d'une voie matérielle
	Group      string             `json:"group"`
	Gain       float64            `json:"gain"`
	Mute       bool               `json:"mute"`
	Solo       bool               `json:"solo"`
	Hidden     bool               `json:"hidden"`
	Color      string             `json:"color"`
	Routes     []bool             `json:"routes,omitempty"`
	RouteGains []float64          `json:"routeGains,omitempty"`
	Sends      []float64          `json:"sends,omitempty"`
	Returns    []float64          `json:"returns,omitempty"`
	Controls   map[string]float64 `json:"controls,omitempty"`
}

// Effect est un effet tel que l'interface l'affiche. On n'a de sens que si Switchable.
type Effect struct {
	Key        string `json:"key"`
	On         bool   `json:"on"`
	Switchable bool   `json:"switchable"`
}

// MacroState est un bouton macro configuré, avec son état lu dans MacroButtons.
type MacroState struct {
	Macro
	On bool `json:"on"`
	// Dormant : la condition d'affichage du bouton n'est pas remplie, il n'est pas montré.
	Dormant bool `json:"dormant,omitempty"`
}

// State est l'état complet envoyé à l'interface.
type State struct {
	Connected  bool          `json:"connected"`
	Title      string        `json:"title"`
	Version    string        `json:"version"`
	StripOrder []int         `json:"stripOrder"` // ordre d'affichage des entrées
	BusOrder   []int         `json:"busOrder"`
	Routes     []string      `json:"routes"`
	Effects    []Effect      `json:"effects"`
	Controls   []ControlInfo `json:"controls"`
	Scenes     []string      `json:"scenes"`
	Presets    []PresetInfo  `json:"presets"`
	Macros     []MacroState  `json:"macros"`
	MacroPages []string      `json:"macroPages"`
	// ActiveScene est la dernière scène rappelée ou enregistrée ; vide : aucune.
	ActiveScene string `json:"activeScene"`
	// Palette des pages du pavé qui en ont une ; la première page a pour clé une chaîne vide.
	MacroPalettes map[string]string `json:"macroPalettes"`
	MicLight      MicLight          `json:"micLight"` // lampe témoin du micro
	Strips        []Channel         `json:"strips"`
	Buses         []Channel         `json:"buses"`
}

// Levels porte les niveaux en dixièmes de dB, un par strip puis un par bus.
type Levels struct {
	Strips []int `json:"s"`
	Buses  []int `json:"b"`
}

// Command est une demande de réglage venue de l'interface.
type Command struct {
	Target  string  `json:"target"` // "strip", "bus" ou "effect"
	Index   int     `json:"index"`
	Param   string  `json:"param"`   // "gain", "mute", "control" ; strip : "solo", "route", "routeGain", "send" ; bus : "return" ; effet : "on"
	Route   string  `json:"route"`   // bus visé quand Param vaut "route" ou "routeGain" (ex. "A1")
	Effect  string  `json:"effect"`  // effet visé par "send", "return" et "on" (ex. "reverb")
	Control string  `json:"control"` // traitement visé par "control" (ex. "comp")
	Value   float64 `json:"value"`
}

func roundTenth(value float64) float64 { return math.Round(value*10) / 10 }

func readSwitch(remote Remote, param string) (bool, error) {
	value, err := remote.Float(param)
	return value != 0, err
}

func readChannel(remote Remote, prefix, name, group string) (Channel, error) {
	gain, err := remote.Float(prefix + ".Gain")
	if err != nil {
		return Channel{}, err
	}
	mute, err := readSwitch(remote, prefix+".Mute")
	if err != nil {
		return Channel{}, err
	}
	// Le libellé est facultatif : une version ancienne peut ne pas l'exposer.
	label, _ := remote.String(prefix + ".Label")
	return Channel{Name: name, Label: label, Group: group, Gain: roundTenth(float64(gain)), Mute: mute}, nil
}

// readEffectLevels lit, pour une voie, le niveau de chaque effet : `param` choisit dans
// la description de l'effet le paramètre d'envoi ou celui de retour.
func readEffectLevels(remote Remote, layout Layout, prefix string, param func(EffectSpec) string) ([]float64, error) {
	levels := make([]float64, len(layout.Effects))
	for i, effect := range layout.Effects {
		level, err := remote.Float(prefix + "." + param(effect))
		if err != nil {
			return nil, err
		}
		levels[i] = roundTenth(float64(level))
	}
	return levels, nil
}

func sendParam(effect EffectSpec) string   { return effect.Send }
func returnParam(effect EffectSpec) string { return effect.Return }

func readStrip(remote Remote, layout Layout, index int, name string) (Channel, error) {
	group := GroupVirtualStrip
	if index < len(layout.PhysicalStrips) {
		group = GroupPhysicalStrip
	}
	prefix := fmt.Sprintf("Strip[%d]", index)
	strip, err := readChannel(remote, prefix, name, group)
	if err != nil {
		return Channel{}, err
	}
	if strip.Solo, err = readSwitch(remote, prefix+".Solo"); err != nil {
		return Channel{}, err
	}
	for _, route := range layout.Routes {
		enabled, err := readSwitch(remote, prefix+"."+route)
		if err != nil {
			return Channel{}, err
		}
		strip.Routes = append(strip.Routes, enabled)
	}
	if layout.sendsFrom(index) {
		if strip.Sends, err = readEffectLevels(remote, layout, prefix, sendParam); err != nil {
			return Channel{}, err
		}
	}
	if layout.RouteGains {
		if strip.RouteGains, err = readRouteGains(remote, layout, index); err != nil {
			return Channel{}, err
		}
	}
	if strip.Controls, err = readControls(remote, layout.StripControls, index, len(layout.PhysicalStrips)); err != nil {
		return Channel{}, err
	}
	if group == GroupPhysicalStrip {
		// Facultatif, comme le libellé : une version ancienne peut ne pas l'exposer.
		strip.Device, _ = remote.String(prefix + ".device.name")
	}
	return strip, nil
}

func readEffects(remote Remote, layout Layout) ([]Effect, error) {
	effects := []Effect{}
	for _, spec := range layout.Effects {
		effect := Effect{Key: spec.Key, Switchable: spec.Switch != ""}
		if effect.Switchable {
			on, err := readSwitch(remote, spec.Switch)
			if err != nil {
				return nil, err
			}
			effect.On = on
		}
		effects = append(effects, effect)
	}
	return effects, nil
}

func readState(remote Remote, layout Layout) (State, error) {
	effects, err := readEffects(remote, layout)
	if err != nil {
		return State{}, err
	}
	state := State{Connected: true, Title: layout.Name, Routes: layout.Routes, Effects: effects, Controls: layout.controlInfos()}
	for i, name := range layout.stripNames() {
		strip, err := readStrip(remote, layout, i, name)
		if err != nil {
			return State{}, err
		}
		state.Strips = append(state.Strips, strip)
	}
	for i, name := range layout.busNames() {
		group := GroupVirtualBus
		if i < len(layout.PhysicalBuses) {
			group = GroupPhysicalBus
		}
		prefix := fmt.Sprintf("Bus[%d]", i)
		bus, err := readChannel(remote, prefix, name, group)
		if err != nil {
			return State{}, err
		}
		if len(layout.Effects) > 0 {
			if bus.Returns, err = readEffectLevels(remote, layout, prefix, returnParam); err != nil {
				return State{}, err
			}
		}
		if bus.Controls, err = readControls(remote, layout.BusControls, i, len(layout.PhysicalBuses)); err != nil {
			return State{}, err
		}
		if group == GroupPhysicalBus {
			bus.Device, _ = remote.String(prefix + ".device.name")
		}
		state.Buses = append(state.Buses, bus)
	}
	return state, nil
}

// peakTenths lit `count` voies consécutives et renvoie la plus forte, en dixièmes de dB.
func peakTenths(remote Remote, levelType LevelType, first, count int) (int, error) {
	peak := float32(0)
	for channel := first; channel < first+count; channel++ {
		value, err := remote.Level(levelType, channel)
		if err != nil {
			return 0, err
		}
		peak = max(peak, value)
	}
	decibels := silenceDecibels
	if peak > 0 {
		decibels = max(silenceDecibels, 20*math.Log10(float64(peak)))
	}
	return int(math.Round(decibels * 10)), nil
}

func readLevels(remote Remote, layout Layout) (Levels, error) {
	levels := Levels{Strips: []int{}, Buses: []int{}}
	channel := 0
	for i := range layout.stripNames() {
		count := virtualStripChannels
		if i < len(layout.PhysicalStrips) {
			count = physicalStripChannels
		}
		peak, err := peakTenths(remote, LevelPostFaderInput, channel, count)
		if err != nil {
			return Levels{}, err
		}
		levels.Strips = append(levels.Strips, peak)
		channel += count
	}
	for i := range layout.busNames() {
		peak, err := peakTenths(remote, LevelOutput, i*busChannels, busChannels)
		if err != nil {
			return Levels{}, err
		}
		levels.Buses = append(levels.Buses, peak)
	}
	return levels, nil
}

func bit(enabled bool) int {
	if enabled {
		return 1
	}
	return 0
}

// script traduit une commande en instruction Voicemeeter. Le nom du paramètre est
// construit ici à partir de listes fermées, jamais repris tel quel de la requête.
func (c Command) script(layout Layout) (string, error) {
	if math.IsNaN(c.Value) || math.IsInf(c.Value, 0) {
		return "", errors.New("valeur invalide")
	}
	if c.Target == "effect" || c.Param == "send" || c.Param == "return" {
		return c.effectScript(layout)
	}
	if c.Param == "control" {
		return c.controlScript(layout)
	}
	if c.Param == "routeGain" {
		return c.routeGainScript(layout)
	}
	var prefix string
	var count int
	switch c.Target {
	case "strip":
		prefix, count = "Strip", len(layout.stripNames())
	case "bus":
		prefix, count = "Bus", len(layout.busNames())
	default:
		return "", fmt.Errorf("cible inconnue : %q", c.Target)
	}
	if c.Index < 0 || c.Index >= count {
		return "", fmt.Errorf("index hors limites : %d", c.Index)
	}
	isStrip := c.Target == "strip"
	switch {
	case c.Param == "gain":
		gain := roundTenth(min(GainMax, max(GainMin, c.Value)))
		return fmt.Sprintf("%s[%d].Gain=%s;", prefix, c.Index, strconv.FormatFloat(gain, 'f', 1, 64)), nil
	case c.Param == "mute":
		return fmt.Sprintf("%s[%d].Mute=%d;", prefix, c.Index, bit(c.Value != 0)), nil
	case c.Param == "solo" && isStrip:
		return fmt.Sprintf("Strip[%d].Solo=%d;", c.Index, bit(c.Value != 0)), nil
	case c.Param == "route" && isStrip:
		if !slices.Contains(layout.Routes, c.Route) {
			return "", fmt.Errorf("bus inconnu : %q", c.Route)
		}
		return fmt.Sprintf("Strip[%d].%s=%d;", c.Index, c.Route, bit(c.Value != 0)), nil
	default:
		return "", fmt.Errorf("paramètre inconnu pour %s : %q", c.Target, c.Param)
	}
}

// effectScript traduit les réglages d'effet : interrupteur d'un effet interne, envoi d'une
// entrée matérielle, retour sur une sortie.
func (c Command) effectScript(layout Layout) (string, error) {
	effect, known := layout.effect(c.Effect)
	if !known {
		return "", fmt.Errorf("effet inconnu : %q", c.Effect)
	}
	level := strconv.FormatFloat(roundTenth(min(EffectLevelMax, max(0, c.Value))), 'f', 1, 64)
	switch {
	case c.Target == "effect" && c.Param == "on" && effect.Switch != "":
		return fmt.Sprintf("%s=%d;", effect.Switch, bit(c.Value != 0)), nil
	case c.Target == "strip" && c.Param == "send" && c.Index >= 0 && layout.sendsFrom(c.Index):
		return fmt.Sprintf("Strip[%d].%s=%s;", c.Index, effect.Send, level), nil
	case c.Target == "bus" && c.Param == "return" && c.Index >= 0 && c.Index < len(layout.busNames()):
		return fmt.Sprintf("Bus[%d].%s=%s;", c.Index, effect.Return, level), nil
	default:
		return "", fmt.Errorf("réglage d'effet refusé : %s %d, %q", c.Target, c.Index, c.Param)
	}
}
