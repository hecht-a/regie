package main

import (
	"fmt"
	"math"
	"slices"
	"strconv"
)

// Traitements d'une voie : compresseur, porte de bruit, égaliseur, limiteur… Dans
// Voicemeeter, un traitement appartient à une entrée (il vaut alors pour tous ses liens) ou
// à une sortie (il vaut pour tout ce qui y arrive) ; aucun n'est propre à un lien. Le seul
// réglage d'un lien est son niveau, Strip[i].GainLayer[j], que seul Potato possède.
//
// La liste est fermée : l'interface nomme un réglage par sa clé, jamais par le nom d'un
// paramètre. Noms et plages viennent de la documentation de l'API
// (VoicemeeterRemoteAPI.pdf, tableaux Strip, Bus et Option).

// Scope dit quelles voies d'une rangée possèdent un réglage.
type Scope int

const (
	ScopeAll Scope = iota
	ScopePhysical
	ScopeVirtual
)

// ControlSpec décrit un réglage. Param est le gabarit du paramètre, où %d reçoit l'indice
// de la voie. Un réglage à choix (le mode d'une sortie) se lit et s'écrit par un paramètre
// 0/1 par choix : sa valeur est alors le rang du choix actif.
type ControlSpec struct {
	Key     string
	Param   string
	Choices []string
	Min     float64
	Max     float64
	Step    float64
	Scope   Scope
	Since   Kind
}

const (
	stepHundredth = 0.01 // les pavés d'Intellipan, qui vont de -0,5 à +0,5
	stepFine      = 0.1
	stepWhole     = 1
)

func knob(key, param string, scope Scope, since Kind) ControlSpec {
	return ControlSpec{Key: key, Param: param, Min: 0, Max: 10, Step: stepFine, Scope: scope, Since: since}
}

func toggle(key, param string, scope Scope, since Kind) ControlSpec {
	return ControlSpec{Key: key, Param: param, Min: 0, Max: 1, Step: stepWhole, Scope: scope, Since: since}
}

func ranged(key, param string, low, high, step float64, scope Scope, since Kind) ControlSpec {
	return ControlSpec{Key: key, Param: param, Min: low, Max: high, Step: step, Scope: scope, Since: since}
}

var stripControls = []ControlSpec{
	knob("gate", "Strip[%d].Gate", ScopePhysical, KindBanana),
	knob("comp", "Strip[%d].Comp", ScopePhysical, KindBanana),
	knob("denoiser", "Strip[%d].Denoiser", ScopePhysical, KindPotato),
	toggle("eq", "Strip[%d].EQ.on", ScopePhysical, KindPotato),
	toggle("eqMemory", "Strip[%d].EQ.AB", ScopePhysical, KindPotato),
	toggle("pitch", "Strip[%d].Pitch.On", ScopePhysical, KindPotato),
	ranged("pitchShift", "Strip[%d].Pitch.PitchValue", -12, 12, stepFine, ScopePhysical, KindPotato),
	ranged("pitchMix", "Strip[%d].Pitch.DryWet", -100, 100, stepWhole, ScopePhysical, KindPotato),
	ranged("pitchLow", "Strip[%d].Pitch.LoFormant", -12, 12, stepFine, ScopePhysical, KindPotato),
	ranged("pitchMid", "Strip[%d].Pitch.MedFormant", -12, 12, stepFine, ScopePhysical, KindPotato),
	ranged("pitchHigh", "Strip[%d].Pitch.HiFormant", -12, 12, stepFine, ScopePhysical, KindPotato),
	ranged("eqLow", "Strip[%d].EQGain1", -12, 12, stepFine, ScopeVirtual, KindStandard),
	ranged("eqMid", "Strip[%d].EQGain2", -12, 12, stepFine, ScopeVirtual, KindStandard),
	ranged("eqHigh", "Strip[%d].EQGain3", -12, 12, stepFine, ScopeVirtual, KindStandard),
	ranged("karaoke", "Strip[%d].Karaoke", 0, 4, stepWhole, ScopeVirtual, KindBanana),
	ranged("limit", "Strip[%d].Limit", -40, 12, stepFine, ScopeAll, KindBanana),
	toggle("mono", "Strip[%d].Mono", ScopeAll, KindStandard),
	// Intellipan : trois pavés à deux axes. La position se règle sur toute entrée, la
	// couleur de voix et la modulation sur les entrées matérielles seulement.
	ranged("panX", "Strip[%d].Pan_x", -0.5, 0.5, stepHundredth, ScopeAll, KindStandard),
	ranged("panY", "Strip[%d].Pan_y", 0, 1, stepHundredth, ScopeAll, KindStandard),
	ranged("colorX", "Strip[%d].Color_x", -0.5, 0.5, stepHundredth, ScopePhysical, KindStandard),
	ranged("colorY", "Strip[%d].Color_y", 0, 1, stepHundredth, ScopePhysical, KindStandard),
	ranged("fxX", "Strip[%d].fx_x", -0.5, 0.5, stepHundredth, ScopePhysical, KindBanana),
	ranged("fxY", "Strip[%d].fx_y", 0, 1, stepHundredth, ScopePhysical, KindBanana),
}

var busControls = []ControlSpec{
	toggle("eq", "Bus[%d].EQ.on", ScopeAll, KindBanana),
	toggle("eqMemory", "Bus[%d].EQ.AB", ScopeAll, KindBanana),
	// D'après la documentation, toute valeur au-dessus de 0 vaut 0 dB : on s'arrête là.
	ranged("limit", "Bus[%d].Limit", -20, 0, stepFine, ScopeAll, KindBanana),
	// 0 : stéréo, 1 : mono, 2 : stéréo inversée.
	ranged("mono", "Bus[%d].Mono", 0, 2, stepWhole, ScopeAll, KindStandard),
	{
		Key: "mode", Scope: ScopeAll, Since: KindBanana, Min: 0, Step: stepWhole,
		Choices: []string{
			"Bus[%d].mode.normal", "Bus[%d].mode.Amix", "Bus[%d].mode.Bmix", "Bus[%d].mode.Repeat", "Bus[%d].mode.Composite",
			"Bus[%d].mode.TVMix", "Bus[%d].mode.UpMix21", "Bus[%d].mode.UpMix41", "Bus[%d].mode.UpMix61",
			"Bus[%d].mode.CenterOnly", "Bus[%d].mode.LFEOnly", "Bus[%d].mode.RearOnly", "Bus[%d].mode.LeftOnly", "Bus[%d].mode.RightOnly",
		},
	},
	ranged("delay", "Option.delay[%d]", 0, 500, stepWhole, ScopePhysical, KindStandard),
}

// routeGainParam est le niveau d'un lien : celui de l'entrée `strip` dans la sortie `bus`.
func routeGainParam(strip, bus int) string { return fmt.Sprintf("Strip[%d].GainLayer[%d]", strip, bus) }

func init() {
	for kind, layout := range layouts {
		layout.StripControls = controlsSince(stripControls, kind)
		layout.BusControls = controlsSince(busControls, kind)
		layout.RouteGains = kind == KindPotato
		layout.AppVolumes = kind == KindPotato
		layouts[kind] = layout
	}
}

func controlsSince(specs []ControlSpec, kind Kind) []ControlSpec {
	var kept []ControlSpec
	for _, spec := range specs {
		if spec.Since <= kind {
			if len(spec.Choices) > 0 {
				spec.Max = float64(len(spec.Choices) - 1)
			}
			kept = append(kept, spec)
		}
	}
	return kept
}

// fits dit si la voie `index`, dans une rangée de `physical` voies matérielles, possède ce réglage.
func (s ControlSpec) fits(index, physical int) bool {
	switch s.Scope {
	case ScopePhysical:
		return index < physical
	case ScopeVirtual:
		return index >= physical
	default:
		return true
	}
}

// first est la première voie de la rangée qui possède ce réglage, ou -1.
func (s ControlSpec) first(count, physical int) int {
	for index := range count {
		if s.fits(index, physical) {
			return index
		}
	}
	return -1
}

func (s ControlSpec) params(index int) []string {
	if len(s.Choices) == 0 {
		return []string{fmt.Sprintf(s.Param, index)}
	}
	params := make([]string, len(s.Choices))
	for i, choice := range s.Choices {
		params[i] = fmt.Sprintf(choice, index)
	}
	return params
}

func (s ControlSpec) read(remote Remote, index int) (float64, error) {
	params := s.params(index)
	if len(s.Choices) == 0 {
		value, err := remote.Float(params[0])
		return s.clamp(float64(value)), err
	}
	// Aucun choix actif ne devrait pas arriver : on rend alors le premier, le mode normal.
	active := 0.0
	for i, param := range params {
		on, err := readSwitch(remote, param)
		if err != nil {
			return 0, err
		}
		if on {
			active = float64(i)
			break
		}
	}
	return active, nil
}

func (s ControlSpec) clamp(value float64) float64 {
	value = min(s.Max, max(s.Min, value))
	switch {
	case s.Step >= stepWhole:
		return math.Round(value)
	case s.Step < stepFine:
		return math.Round(value*100) / 100
	}
	return roundTenth(value)
}

// decimals est le nombre de chiffres après la virgule qu'il faut pour écrire ce réglage.
func (s ControlSpec) decimals() int {
	switch {
	case s.Step >= stepWhole:
		return 0
	case s.Step < stepFine:
		return 2
	}
	return 1
}

// script écrit le réglage d'une voie. La valeur est bornée ici, quelle que soit la demande.
func (s ControlSpec) script(index int, value float64) string {
	value = s.clamp(value)
	if len(s.Choices) > 0 {
		return fmt.Sprintf(s.Choices[int(value)], index) + "=1;"
	}
	return fmt.Sprintf(s.Param, index) + "=" + strconv.FormatFloat(value, 'f', s.decimals(), 64) + ";"
}

func findControl(specs []ControlSpec, key string) (ControlSpec, bool) {
	index := slices.IndexFunc(specs, func(spec ControlSpec) bool { return spec.Key == key })
	if index < 0 {
		return ControlSpec{}, false
	}
	return specs[index], true
}

// controls rend les réglages d'une rangée (« strip » ou « bus »), avec le nombre de voies
// de la rangée et celui de ses voies matérielles.
func (l Layout) controls(target string) (specs []ControlSpec, count, physical int, known bool) {
	switch target {
	case "strip":
		return l.StripControls, len(l.stripNames()), len(l.PhysicalStrips), true
	case "bus":
		return l.BusControls, len(l.busNames()), len(l.PhysicalBuses), true
	default:
		return nil, 0, 0, false
	}
}

// readableControls ne garde que les réglages que ce Voicemeeter sait lire, essayés sur la
// première voie qui les possède, et rend la clé de ceux qu'il a fallu écarter.
func readableControls(remote Remote, target string, specs []ControlSpec, count, physical int) (kept []ControlSpec, dropped []string) {
	for _, spec := range specs {
		index := spec.first(count, physical)
		if index < 0 {
			continue
		}
		// Chaque paramètre du réglage doit se lire : pour un réglage à choix, tous ses choix.
		unreadable := slices.ContainsFunc(spec.params(index), func(param string) bool {
			_, err := remote.Float(param)
			return err != nil
		})
		if unreadable {
			dropped = append(dropped, target+"."+spec.Key)
		} else {
			kept = append(kept, spec)
		}
	}
	return kept, dropped
}

// readControls lit les réglages que possède la voie `index`.
func readControls(remote Remote, specs []ControlSpec, index, physical int) (map[string]float64, error) {
	values := map[string]float64{}
	for _, spec := range specs {
		if !spec.fits(index, physical) {
			continue
		}
		value, err := spec.read(remote, index)
		if err != nil {
			return nil, err
		}
		values[spec.Key] = value
	}
	if len(values) == 0 {
		return nil, nil
	}
	return values, nil
}

func readRouteGains(remote Remote, layout Layout, strip int) ([]float64, error) {
	gains := make([]float64, len(layout.Routes))
	for bus := range layout.Routes {
		gain, err := remote.Float(routeGainParam(strip, bus))
		if err != nil {
			return nil, err
		}
		gains[bus] = roundTenth(float64(gain))
	}
	return gains, nil
}

// ControlInfo décrit un réglage à l'interface : sa rangée, sa clé et ses bornes.
type ControlInfo struct {
	Target string  `json:"target"`
	Key    string  `json:"key"`
	Min    float64 `json:"min"`
	Max    float64 `json:"max"`
	Step   float64 `json:"step"`
}

func (l Layout) controlInfos() []ControlInfo {
	infos := []ControlInfo{}
	for _, target := range []string{"strip", "bus"} {
		specs, _, _, _ := l.controls(target)
		for _, spec := range specs {
			infos = append(infos, ControlInfo{Target: target, Key: spec.Key, Min: spec.Min, Max: spec.Max, Step: spec.Step})
		}
	}
	return infos
}

// controlScript traduit le réglage d'un traitement, sur une voie qui le possède.
func (c Command) controlScript(layout Layout) (string, error) {
	specs, count, physical, known := layout.controls(c.Target)
	if !known || c.Index < 0 || c.Index >= count {
		return "", fmt.Errorf("réglage refusé : %s %d", c.Target, c.Index)
	}
	spec, found := findControl(specs, c.Control)
	if !found || !spec.fits(c.Index, physical) {
		return "", fmt.Errorf("réglage inconnu pour %s %d : %q", c.Target, c.Index, c.Control)
	}
	return spec.script(c.Index, c.Value), nil
}

// routeGainScript règle le niveau d'un lien.
func (c Command) routeGainScript(layout Layout) (string, error) {
	bus := slices.Index(layout.Routes, c.Route)
	if !layout.RouteGains || c.Target != "strip" || c.Index < 0 || c.Index >= len(layout.stripNames()) || bus < 0 {
		return "", fmt.Errorf("niveau de lien refusé : %s %d vers %q", c.Target, c.Index, c.Route)
	}
	gain := roundTenth(min(GainMax, max(GainMin, c.Value)))
	return routeGainParam(c.Index, bus) + "=" + strconv.FormatFloat(gain, 'f', 1, 64) + ";", nil
}
