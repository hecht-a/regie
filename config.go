package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"unicode"
	"unicode/utf8"
)

const (
	maxChannels     = 8 // strips ou bus de la plus grande édition (Potato)
	maxScenes       = 12
	maxSceneNameLen = 24
	maxMacros       = 24
	maxMacroIndex   = 79 // MacroButtons numérote ses boutons de 0 à 79
)

// SceneChannel est le réglage d'une voie mémorisé dans une scène.
type SceneChannel struct {
	Gain   float64 `json:"gain"`
	Mute   bool    `json:"mute"`
	Routes []bool  `json:"routes,omitempty"`
}

// Scene est un état complet du mixeur, rappelable d'un appui. Le solo, réglage
// passager, n'en fait pas partie.
type Scene struct {
	Name   string         `json:"name"`
	Strips []SceneChannel `json:"strips"`
	Buses  []SceneChannel `json:"buses"`
}

// Macro désigne un bouton de l'application MacroButtons. L'API ne donne ni la liste ni
// le nom des boutons : c'est l'utilisateur qui les déclare ici.
type Macro struct {
	Index  int    `json:"index"`
	Label  string `json:"label"`
	Toggle bool   `json:"toggle"` // true : bouton à deux positions ; false : impulsion
}

// channelColors est la palette proposée pour repérer une voie.
var channelColors = []string{"red", "orange", "yellow", "green", "teal", "blue", "purple", "pink"}

// customColorPattern décrit une couleur libre, choisie hors palette : #rrggbb en minuscules.
var customColorPattern = regexp.MustCompile(`^#[0-9a-f]{6}$`)

// validColor accepte une couleur de la palette ou une couleur libre.
func validColor(color string) bool {
	return slices.Contains(channelColors, color) || customColorPattern.MatchString(color)
}

// Config regroupe les réglages propres à la télécommande, partagés par tous les appareils.
type Config struct {
	HiddenStrips []int          `json:"hiddenStrips"`
	HiddenBuses  []int          `json:"hiddenBuses"`
	StripOrder   []int          `json:"stripOrder"` // ordre d'affichage ; vide : ordre de Voicemeeter
	BusOrder     []int          `json:"busOrder"`
	StripColors  map[int]string `json:"stripColors"`
	BusColors    map[int]string `json:"busColors"`
	Scenes       []Scene        `json:"scenes"`
	Macros       []Macro        `json:"macros"`
}

// normalizeOrder valide un ordre d'affichage : des index de voies, sans doublon.
func normalizeOrder(order []int) ([]int, error) {
	seen := map[int]bool{}
	for _, index := range order {
		if index < 0 || index >= maxChannels {
			return nil, fmt.Errorf("index de voie hors limites : %d", index)
		}
		if seen[index] {
			return nil, fmt.Errorf("voie citée deux fois : %d", index)
		}
		seen[index] = true
	}
	return slices.Clone(order), nil
}

// completeOrder donne l'ordre d'affichage de `count` voies : celles de l'ordre enregistré
// d'abord, puis les voies qu'il ne cite pas (nouvelle édition de Voicemeeter, par exemple).
func completeOrder(order []int, count int) []int {
	complete := make([]int, 0, count)
	for _, index := range order {
		if index < count && !slices.Contains(complete, index) {
			complete = append(complete, index)
		}
	}
	for index := range count {
		if !slices.Contains(complete, index) {
			complete = append(complete, index)
		}
	}
	return complete
}

// withColor renvoie les couleurs avec celle d'une voie changée ("" : aucune couleur).
func withColor(colors map[int]string, index int, color string) (map[int]string, error) {
	if index < 0 || index >= maxChannels {
		return nil, fmt.Errorf("index de voie hors limites : %d", index)
	}
	if color != "" && !validColor(color) {
		return nil, fmt.Errorf("couleur inconnue : %q", color)
	}
	updated := map[int]string{}
	for key, value := range colors {
		updated[key] = value
	}
	if color == "" {
		delete(updated, index)
	} else {
		updated[index] = color
	}
	return updated, nil
}

// ConfigStore enregistre la configuration dans un fichier. Sans chemin (mode démo,
// tests), rien n'est écrit.
type ConfigStore struct {
	path string
}

func (s ConfigStore) Load() (Config, error) {
	var config Config
	if s.path == "" {
		return config, nil
	}
	content, err := os.ReadFile(s.path)
	if errors.Is(err, fs.ErrNotExist) {
		return config, nil
	}
	if err != nil {
		return config, err
	}
	if err := json.Unmarshal(content, &config); err != nil {
		return Config{}, fmt.Errorf("configuration illisible (%s) : %w", s.path, err)
	}
	return config, nil
}

// Save écrit dans un fichier temporaire puis le renomme : une coupure de courant ne
// laisse jamais un fichier à moitié écrit.
func (s ConfigStore) Save(config Config) error {
	if s.path == "" {
		return nil
	}
	content, err := json.MarshalIndent(config, "", "  ")
	if err != nil {
		return err
	}
	temporary := s.path + ".tmp"
	if err := os.WriteFile(temporary, content, 0o600); err != nil {
		return err
	}
	return os.Rename(temporary, filepath.Clean(s.path))
}

// normalizeHidden valide une liste d'index de voies masquées, la trie et la dédoublonne.
func normalizeHidden(indexes []int) ([]int, error) {
	hidden := slices.Clone(indexes)
	slices.Sort(hidden)
	hidden = slices.Compact(hidden)
	for _, index := range hidden {
		if index < 0 || index >= maxChannels {
			return nil, fmt.Errorf("index de voie hors limites : %d", index)
		}
	}
	if hidden == nil {
		hidden = []int{}
	}
	return hidden, nil
}

// normalizeName valide un nom saisi par l'utilisateur (scène, bouton macro).
func normalizeName(name string) (string, error) {
	name = strings.TrimSpace(name)
	switch {
	case name == "":
		return "", errors.New("nom vide")
	case utf8.RuneCountInString(name) > maxSceneNameLen:
		return "", fmt.Errorf("nom trop long (%d caractères au plus)", maxSceneNameLen)
	case strings.ContainsFunc(name, unicode.IsControl):
		return "", errors.New("nom invalide")
	}
	return name, nil
}

func (c Config) macroIndex(button int) int {
	return slices.IndexFunc(c.Macros, func(macro Macro) bool { return macro.Index == button })
}

// macroScript met un bouton macro à l'état voulu (enfoncé ou relâché).
func macroScript(button int, pressed bool) string {
	return fmt.Sprintf("Command.Button[%d].State=%d;", button, bit(pressed))
}

func (c Config) sceneIndex(name string) int {
	return slices.IndexFunc(c.Scenes, func(scene Scene) bool { return scene.Name == name })
}

func (c Config) sceneNames() []string {
	names := make([]string, len(c.Scenes))
	for i, scene := range c.Scenes {
		names[i] = scene.Name
	}
	return names
}

// sceneFromState mémorise l'état courant sous un nom.
func sceneFromState(name string, state State) Scene {
	scene := Scene{Name: name}
	for _, strip := range state.Strips {
		scene.Strips = append(scene.Strips, SceneChannel{Gain: strip.Gain, Mute: strip.Mute, Routes: slices.Clone(strip.Routes)})
	}
	for _, bus := range state.Buses {
		scene.Buses = append(scene.Buses, SceneChannel{Gain: bus.Gain, Mute: bus.Mute})
	}
	return scene
}

// script traduit la scène en instructions Voicemeeter, limitées à ce que l'édition
// en cours possède (une scène peut venir d'une édition plus grande).
func (s Scene) script(layout Layout) string {
	var script strings.Builder
	write := func(prefix string, index int, channel SceneChannel) {
		gain := min(GainMax, max(GainMin, channel.Gain))
		fmt.Fprintf(&script, "%s[%d].Gain=%.1f;%s[%d].Mute=%d;", prefix, index, gain, prefix, index, bit(channel.Mute))
	}
	for i, strip := range s.Strips[:min(len(s.Strips), len(layout.stripNames()))] {
		write("Strip", i, strip)
		for j, enabled := range strip.Routes[:min(len(strip.Routes), len(layout.Routes))] {
			fmt.Fprintf(&script, "Strip[%d].%s=%d;", i, layout.Routes[j], bit(enabled))
		}
	}
	for i, bus := range s.Buses[:min(len(s.Buses), len(layout.busNames()))] {
		write("Bus", i, bus)
	}
	return script.String()
}
