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

	physicalStripChannels = 2 // voies de niveau par strip physique
	virtualStripChannels  = 8 // voies de niveau par strip virtuel
	busChannels           = 8 // voies de niveau par bus
	silenceDecibels       = -60.0
)

// Layout décrit les strips et les bus d'une édition de Voicemeeter. Routes liste les
// paramètres d'envoi d'un strip vers les bus (Strip[i].A1…), dans l'ordre des bus.
type Layout struct {
	Name           string
	PhysicalStrips []string
	VirtualStrips  []string
	PhysicalBuses  []string
	VirtualBuses   []string
	Routes         []string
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
		Routes: []string{"A1", "A2", "A3", "A4", "A5", "B1", "B2", "B3"},
	},
}

func (l Layout) stripNames() []string { return slices.Concat(l.PhysicalStrips, l.VirtualStrips) }
func (l Layout) busNames() []string   { return slices.Concat(l.PhysicalBuses, l.VirtualBuses) }

// Channel est un strip ou un bus tel que l'interface l'affiche. Solo et Routes ne
// concernent que les strips ; Hidden vient de la configuration de la télécommande.
type Channel struct {
	Name   string  `json:"name"`
	Label  string  `json:"label"`
	Group  string  `json:"group"`
	Gain   float64 `json:"gain"`
	Mute   bool    `json:"mute"`
	Solo   bool    `json:"solo"`
	Hidden bool    `json:"hidden"`
	Color  string  `json:"color"`
	Routes []bool  `json:"routes,omitempty"`
}

// MacroState est un bouton macro configuré, avec son état lu dans MacroButtons.
type MacroState struct {
	Macro
	On bool `json:"on"`
}

// State est l'état complet envoyé à l'interface.
type State struct {
	Connected  bool         `json:"connected"`
	Title      string       `json:"title"`
	Version    string       `json:"version"`
	StripOrder []int        `json:"stripOrder"` // ordre d'affichage des entrées
	BusOrder   []int        `json:"busOrder"`
	Routes     []string     `json:"routes"`
	Scenes     []string     `json:"scenes"`
	Macros     []MacroState `json:"macros"`
	Strips     []Channel    `json:"strips"`
	Buses      []Channel    `json:"buses"`
}

// Levels porte les niveaux en dixièmes de dB, un par strip puis un par bus.
type Levels struct {
	Strips []int `json:"s"`
	Buses  []int `json:"b"`
}

// Command est une demande de réglage venue de l'interface.
type Command struct {
	Target string  `json:"target"` // "strip" ou "bus"
	Index  int     `json:"index"`
	Param  string  `json:"param"` // "gain", "mute", et pour un strip "solo" ou "route"
	Route  string  `json:"route"` // bus visé quand Param vaut "route" (ex. "A1")
	Value  float64 `json:"value"`
}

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
	return Channel{Name: name, Label: label, Group: group, Gain: math.Round(float64(gain)*10) / 10, Mute: mute}, nil
}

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
	return strip, nil
}

func readState(remote Remote, layout Layout) (State, error) {
	state := State{Connected: true, Title: layout.Name, Routes: layout.Routes}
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
		bus, err := readChannel(remote, fmt.Sprintf("Bus[%d]", i), name, group)
		if err != nil {
			return State{}, err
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
	if math.IsNaN(c.Value) || math.IsInf(c.Value, 0) {
		return "", errors.New("valeur invalide")
	}
	isStrip := c.Target == "strip"
	switch {
	case c.Param == "gain":
		gain := math.Round(min(GainMax, max(GainMin, c.Value))*10) / 10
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
