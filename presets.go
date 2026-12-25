package main

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"strings"
)

// Effets préfaits : un jeu de traitements appliqué d'un coup à une voie. Quelques-uns
// sont fournis ; les autres sont les réglages d'une voie, enregistrés sous un nom pour
// les redonner plus tard à la même voie ou à une autre. Un effet préfait ne nomme que
// des traitements de la liste fermée (voir controls.go), et leurs valeurs sont bornées à
// l'application : il ne peut rien écrire d'autre dans Voicemeeter.

const (
	maxPresets    = 24
	presetNeutral = "Neutre" // remet au repos tous les traitements de la voie
)

// Preset règle des traitements d'une entrée (« strip ») ou d'une sortie (« bus »), par clé.
type Preset struct {
	Name     string             `json:"name"`
	Target   string             `json:"target"`
	Controls map[string]float64 `json:"controls"`
}

// PresetInfo est ce que l'interface sait d'un effet préfait : les traitements qu'il
// règle, pour ne le proposer qu'aux voies qui en possèdent au moins un.
type PresetInfo struct {
	Name    string   `json:"name"`
	Target  string   `json:"target"`
	Keys    []string `json:"keys"`
	BuiltIn bool     `json:"builtIn"`
}

// Les effets fournis. Ceux d'une voix règlent des traitements des entrées matérielles,
// les deux suivants l'égaliseur des entrées virtuelles (musique, jeu, discussion).
var builtinPresets = []Preset{
	{Name: "Voix chaude", Target: "strip", Controls: map[string]float64{"comp": 4, "gate": 2, "colorX": -0.2, "colorY": 0.2}},
	{Name: "Anti-bruit", Target: "strip", Controls: map[string]float64{"gate": 4, "denoiser": 5}},
	{Name: "Voix radio", Target: "strip", Controls: map[string]float64{"comp": 6.5, "gate": 3, "colorX": 0.15, "colorY": 0}},
	{Name: "Basses renforcées", Target: "strip", Controls: map[string]float64{"eqLow": 4, "eqMid": 0, "eqHigh": -1}},
	{Name: "Voix en avant", Target: "strip", Controls: map[string]float64{"eqLow": -3, "eqMid": 3, "eqHigh": 1}},
	{Name: presetNeutral, Target: "strip"},
	{Name: presetNeutral, Target: "bus"},
}

// neutral est la valeur de repos d'un traitement : zéro, sauf un limiteur, qui n'agit plus
// tout en haut de sa course.
func (s ControlSpec) neutral() float64 {
	if s.Key == "limit" {
		return s.Max
	}
	return s.clamp(0)
}

func isBuiltinPreset(target, name string) bool {
	return slices.ContainsFunc(builtinPresets, func(preset Preset) bool {
		return preset.Target == target && strings.EqualFold(preset.Name, name)
	})
}

func (c Config) presetIndex(target, name string) int {
	return slices.IndexFunc(c.Presets, func(preset Preset) bool { return preset.Target == target && preset.Name == name })
}

// presets rend les effets préfaits de cette édition de Voicemeeter, fournis puis
// enregistrés. « Neutre » y reçoit tous les traitements de la rangée, au repos.
func (h *Hub) presets() []Preset {
	all := make([]Preset, 0, len(builtinPresets)+len(h.config.Presets))
	for _, preset := range builtinPresets {
		if preset.Name == presetNeutral {
			specs, _, _, _ := h.layout.controls(preset.Target)
			preset.Controls = map[string]float64{}
			for _, spec := range specs {
				preset.Controls[spec.Key] = spec.neutral()
			}
		}
		all = append(all, preset)
	}
	return append(all, h.config.Presets...)
}

// presetInfos décrit les effets préfaits à l'interface. Un effet dont cette édition ne
// possède aucun traitement n'est pas proposé.
func (h *Hub) presetInfos() []PresetInfo {
	infos := []PresetInfo{}
	for _, preset := range h.presets() {
		specs, _, _, known := h.layout.controls(preset.Target)
		if !known {
			continue
		}
		var keys []string
		for _, spec := range specs {
			if _, set := preset.Controls[spec.Key]; set {
				keys = append(keys, spec.Key)
			}
		}
		if len(keys) > 0 {
			infos = append(infos, PresetInfo{Name: preset.Name, Target: preset.Target, Keys: keys, BuiltIn: isBuiltinPreset(preset.Target, preset.Name)})
		}
	}
	return infos
}

// ApplyPreset applique un effet préfait à une voie : seuls les traitements que la voie
// possède sont réglés, les autres restent comme ils sont.
func (h *Hub) ApplyPreset(ctx context.Context, target string, index int, name string) error {
	return h.do(ctx, func() error {
		if !h.connected {
			return ErrNoServer
		}
		specs, count, physical, known := h.layout.controls(target)
		if !known || index < 0 || index >= count {
			return invalid(fmt.Errorf("voie inconnue : %s %d", target, index))
		}
		presets := h.presets()
		position := slices.IndexFunc(presets, func(preset Preset) bool { return preset.Target == target && preset.Name == name })
		if position < 0 {
			return invalid(fmt.Errorf("effet préfait inconnu : %q", name))
		}
		var script strings.Builder
		for _, spec := range specs {
			if value, set := presets[position].Controls[spec.Key]; set && spec.fits(index, physical) {
				script.WriteString(spec.script(index, value))
			}
		}
		if script.Len() == 0 {
			return invalid(errors.New("cet effet ne règle rien sur cette voie"))
		}
		return h.run(script.String())
	})
}

// SavePreset enregistre les traitements d'une voie, tels qu'ils sont, sous un nom ; un nom
// déjà pris par un effet enregistré le remplace.
func (h *Hub) SavePreset(ctx context.Context, target string, index int, name string) error {
	return h.do(ctx, func() error {
		name, err := normalizeName(name)
		if err != nil {
			return invalid(err)
		}
		if !h.connected {
			return ErrNoServer
		}
		specs, count, physical, known := h.layout.controls(target)
		if !known || index < 0 || index >= count {
			return invalid(fmt.Errorf("voie inconnue : %s %d", target, index))
		}
		if isBuiltinPreset(target, name) {
			return invalid(fmt.Errorf("« %s » est un effet fourni : choisis un autre nom", name))
		}
		controls, err := readControls(h.remote, specs, index, physical)
		if err != nil {
			return h.failed(err)
		}
		if len(controls) == 0 {
			return invalid(errors.New("cette voie n'a aucun traitement à enregistrer"))
		}
		updated := h.config
		updated.Presets = slices.Clone(h.config.Presets)
		preset := Preset{Name: name, Target: target, Controls: controls}
		if position := updated.presetIndex(target, name); position >= 0 {
			updated.Presets[position] = preset
		} else if len(updated.Presets) >= maxPresets {
			return invalid(fmt.Errorf("%d effets enregistrés au plus", maxPresets))
		} else {
			updated.Presets = append(updated.Presets, preset)
		}
		return h.saveConfig(updated)
	})
}

// DeletePreset supprime un effet enregistré ; les effets fournis ne se suppriment pas.
func (h *Hub) DeletePreset(ctx context.Context, target, name string) error {
	return h.do(ctx, func() error {
		position := h.config.presetIndex(target, name)
		if position < 0 {
			return invalid(fmt.Errorf("effet enregistré inconnu : %q", name))
		}
		updated := h.config
		updated.Presets = slices.Delete(slices.Clone(h.config.Presets), position, position+1)
		return h.saveConfig(updated)
	})
}
