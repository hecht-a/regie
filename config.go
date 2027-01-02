package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"maps"
	"math"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"
)

const (
	maxChannels     = 8 // strips ou bus de la plus grande édition (Potato)
	maxScenes       = 12
	maxSceneNameLen = 24
	maxMacros       = 48
	maxMacroIndex   = 79 // MacroButtons numérote ses boutons de 0 à 79
	maxMacroIconLen = 8  // un émoji peut compter plusieurs caractères assemblés

	// Grille du pavé de boutons, où chaque bouton se place et se dimensionne librement.
	// L'interface dessine la même : macroGridColumns y figure aussi.
	macroGridColumns = 12
	macroGridRows    = 96 // bien au-delà de 48 boutons : seulement une borne contre l'absurde
)

// Ce que fait un bouton : piloter MacroButtons, ou agir directement sur le mixeur. Les
// actions forment une liste fermée : aucun script libre ne passe par ici.
const (
	macroKindButton = ""       // actionne un bouton de MacroButtons
	macroKindScene  = "scene"  // rappelle une scène
	macroKindMute   = "mute"   // coupe ou rétablit plusieurs voies d'un coup
	macroKindGain   = "gain"   // met plusieurs voies à un niveau donné
	macroKindStep   = "step"   // monte ou baisse plusieurs voies d'un cran à chaque appui
	macroKindApp    = "app"    // ouvre une application du PC
	macroKindRoute  = "route"  // ouvre ou ferme le lien d'une entrée vers une sortie
	macroKindMedia  = "media"  // presse une touche multimédia du PC
	macroKindLabel  = "label"  // n'agit pas : un titre posé sur le pavé pour séparer des zones
	macroKindValue  = "value"  // case en direct : montre le morceau en cours, un niveau, la charge du PC
	macroKindFader  = "fader"  // curseur posé sur le pavé : le niveau d'une voie ou le volume d'une application
	macroKindStrip  = "strip"  // tuile de voie : la tranche d'une voie posée sur le pavé (fader, vumètre, coupure)
	macroKindFolder = "folder" // n'agit pas sur le PC : déplie un groupe d'autres boutons dans le pavé
	macroKindRest   = "rest"   // n'agit pas sur le PC : affiche l'écran de repos de la tablette
	macroKindMixer  = "mixer"  // tuile de mixage : quelques voies, chacune avec son curseur, son vumètre et sa coupure
	macroKindChoice = "choice" // sélecteur : parmi quelques voies, une seule reste ouverte (casque ou enceintes)
	macroKindLight  = "light"  // allume ou éteint une lumière de la maison (lampe, pièce, zone)
	macroKindGlow   = "glow"   // rappelle une scène de lumières
	macroKindDim    = "dim"    // éclaircit, assombrit, réchauffe ou refroidit une lumière d'un cran à chaque appui
	macroKindEffect = "effect" // lance un effet sur une lampe (bougie, feu…), ou l'arrête
	macroKindFlash  = "flash"  // fait clignoter une lumière

	valuePlaying = "playing" // le morceau en lecture ; la toucher fait lecture ou pause
	valueLevel   = "level"   // le niveau d'une voie
	valueSystem  = "system"  // la charge du processeur et la mémoire du PC
	valueScene   = "scene"   // la scène active, et de quoi en rappeler une autre
	valueWarmth  = "warmth"  // pour un curseur de lumière : la température de son blanc, pas sa luminosité

	maxMixerChannels  = 6 // voies d'une tuile de mixage : au-delà, les curseurs ne se manient plus
	minChoiceChannels = 2 // un sélecteur choisit entre deux voies au moins
	maxChoiceChannels = 4

	displayLive = "live" // le bouton écrit son état en toutes lettres et montre le niveau de sa voie

	maxChannelLabelLen = 24 // nom donné à une voie depuis la télécommande

	maxMacroStep = 12.0 // plus grand cran d'un bouton « un cran », en dB
	stepGrain    = 0.5  // un cran se compte en demi-décibels

	maxAppIDLen = 260 // longueur maximale d'un chemin sous Windows
)

// Ce qu'un bouton montre, et à quelle taille : des listes fermées, la première valeur
// (vide) étant le réglage d'origine.
var (
	macroDisplays = []string{"", "icon", "label", displayLive}
	macroSizes    = []string{"", "small", "large", "fit"}
	// Style et forme d'un bouton ; vide : ceux que l'appareil a choisis pour tout le pavé.
	macroStyles = []string{"", "solid", "outline", "subtle", "tinted"}
	macroShapes = []string{"", "rounded", "square", "pill"}
	// Palettes de couleurs d'une page du pavé ; vide : les couleurs d'origine.
	macroPalettes = []string{"", "pastel", "mist", "ocean", "ember", "slate"}
)

// appSoundPattern décrit l'identifiant d'une application du mélangeur de Windows : le nom
// de son programme, en minuscules, sans dossier.
// Une icône de Régie s'écrit « icon:mic » : le serveur n'en garde que le nom, l'interface
// seule sait la dessiner. Tout autre texte est un émoji.
const iconNamePrefix = "icon:"

var iconNamePattern = regexp.MustCompile(`^[a-z][a-z0-9-]{0,23}$`)

var appSoundPattern = regexp.MustCompile(`^[^\\/:*?"<>|\x00-\x1f]{1,64}$`)

// ChannelRef désigne une voie visée par un bouton d'action.
type ChannelRef struct {
	Target string `json:"target"` // "strip" ou "bus"
	Index  int    `json:"index"`
}

// normalizeChannels valide les voies visées par un bouton d'action.
func normalizeChannels(channels []ChannelRef) ([]ChannelRef, error) {
	if len(channels) == 0 {
		return nil, errors.New("aucune voie choisie")
	}
	if len(channels) > 2*maxChannels {
		return nil, errors.New("trop de voies")
	}
	seen := map[ChannelRef]bool{}
	for _, channel := range channels {
		switch {
		case channel.Target != "strip" && channel.Target != "bus":
			return nil, fmt.Errorf("cible inconnue : %q", channel.Target)
		case channel.Index < 0 || channel.Index >= maxChannels:
			return nil, fmt.Errorf("index de voie hors limites : %d", channel.Index)
		case seen[channel]:
			return nil, fmt.Errorf("voie citée deux fois : %s %d", channel.Target, channel.Index)
		}
		seen[channel] = true
	}
	return slices.Clone(channels), nil
}

// Façons d'actionner un bouton macro.
const (
	macroPulse  = "pulse"  // un appui bref, relâché par le serveur
	macroToggle = "toggle" // deux positions
	macroHold   = "hold"   // enfoncé tant que le doigt reste posé
)

// SceneChannel est le réglage d'une voie mémorisé dans une scène. Sends et Returns
// manquent dans les scènes d'avant les effets : les rappeler laisse alors les effets
// comme ils sont. Il en va de même de RouteGains (niveau de chaque lien) et de Controls
// (traitements de la voie), venus plus tard encore.
type SceneChannel struct {
	Gain       float64            `json:"gain"`
	Mute       bool               `json:"mute"`
	Routes     []bool             `json:"routes,omitempty"`
	RouteGains []float64          `json:"routeGains,omitempty"`
	Sends      []float64          `json:"sends,omitempty"`
	Returns    []float64          `json:"returns,omitempty"`
	Controls   map[string]float64 `json:"controls,omitempty"`
}

// Scene est un état complet du mixeur, rappelable d'un appui. Le solo, réglage
// passager, n'en fait pas partie, pas plus que l'interrupteur général d'un effet.
type Scene struct {
	Name   string         `json:"name"`
	Strips []SceneChannel `json:"strips"`
	Buses  []SceneChannel `json:"buses"`
}

// Macro désigne un bouton de l'application MacroButtons. L'API ne donne ni la liste ni
// le nom des boutons : c'est l'utilisateur qui les déclare ici.
type Macro struct {
	ID    int    `json:"id"`    // identifiant stable, attribué par le serveur
	Index int    `json:"index"` // numéro du bouton dans MacroButtons
	Label string `json:"label"`
	Mode  string `json:"mode"`
	// Kind dit ce que fait le bouton. Selon lui, seuls certains champs comptent : Index
	// et Mode pour MacroButtons, Scene pour une scène, Channels (et Gain) pour les voies.
	Kind     string       `json:"kind,omitempty"`
	Scene    string       `json:"scene,omitempty"`
	Channels []ChannelRef `json:"channels,omitempty"`
	Gain     float64      `json:"gain,omitempty"`    // niveau visé, en dB
	Step     float64      `json:"step,omitempty"`    // cran d'un bouton « un cran », en dB : positif pour monter
	App      string       `json:"app,omitempty"`     // identifiant d'un raccourci du menu Démarrer
	Route    string       `json:"route,omitempty"`   // sortie du lien qu'ouvre et ferme le bouton (A1, B2…)
	Media    string       `json:"media,omitempty"`   // touche multimédia à presser
	Invert   bool         `json:"invert,omitempty"`  // coupure maintenue à l'envers : voies rétablies tant qu'on appuie
	Color    string       `json:"color,omitempty"`   // palette ou #rrggbb, comme pour une voie
	Icon     string       `json:"icon,omitempty"`    // icône de Régie (« icon:mic ») ou émoji, au-dessus du libellé
	IconOn   string       `json:"iconOn,omitempty"`  // icône du bouton quand il est allumé ; vide : la même
	Wide     bool         `json:"wide,omitempty"`    // double largeur
	Group    string       `json:"group,omitempty"`   // intertitre sous lequel ranger le bouton
	Confirm  bool         `json:"confirm,omitempty"` // demande un second appui avant d'agir
	Display  string       `json:"display,omitempty"` // ce que montre le bouton : tout (vide), « icon » ou « label »
	Size     string       `json:"size,omitempty"`    // taille de l'icône et du texte : normale (vide), « small », « large », « fit »
	Style    string       `json:"style,omitempty"`   // plein (« solid »), contour (« outline »), discret (« subtle »), teinté (« tinted ») ; vide : comme le pavé
	Shape    string       `json:"shape,omitempty"`   // coins doux (« rounded »), vifs (« square »), gélule (« pill ») ; vide : comme le pavé
	ColorOn  string       `json:"colorOn,omitempty"` // couleur du bouton quand il est allumé ; vide : la même
	Page     string       `json:"page,omitempty"`    // page du pavé où il se trouve ; vide : la première
	Value    string       `json:"value,omitempty"`   // ce que montre une case en direct
	Sound    string       `json:"sound,omitempty"`   // application dont un curseur règle le volume (spotify.exe)
	Light    string       `json:"light,omitempty"`   // lumière qu'un bouton allume, ou dont un curseur règle la luminosité
	Glow     string       `json:"glow,omitempty"`    // scène de lumières à rappeler
	// Réglages d'un bouton de lumière. LightMode dit ce que fait un appui : allumer puis
	// éteindre (vide), seulement allumer (« on ») ou seulement éteindre (« off »).
	LightMode string  `json:"lightMode,omitempty"`
	Level     int     `json:"level,omitempty"`  // luminosité donnée en allumant, de 1 à 100 ; pour un cran, sa taille
	Tint      string  `json:"tint,omitempty"`   // couleur donnée en allumant, #rrggbb ; première couleur d'un clignotement
	Tint2     string  `json:"tint2,omitempty"`  // seconde couleur d'un clignotement
	Warmth    int     `json:"warmth,omitempty"` // blanc donné en allumant, en mireks
	Fade      float64 `json:"fade,omitempty"`   // durée du fondu, en secondes
	Shift     string  `json:"shift,omitempty"`  // sens d'un cran : « brighter », « darker », « warmer », « cooler »
	Effect    string  `json:"effect,omitempty"` // effet à jouer
	Lively    bool    `json:"lively,omitempty"` // scène de lumières animée
	Last      int     `json:"last,omitempty"`   // secondes de clignotement ; 0 : un seul battement
	Items     []int   `json:"items,omitempty"`  // boutons rangés dans un dossier, par identifiant, dans l'ordre
	// Condition d'affichage : vide (toujours visible), « app » (ShowApp est ouverte) ou
	// « scene » (ShowScene est la dernière scène rappelée).
	ShowIf    string `json:"showIf,omitempty"`
	ShowApp   string `json:"showApp,omitempty"`
	ShowScene string `json:"showScene,omitempty"`
	Image     string `json:"image,omitempty"` // empreinte d'une image envoyée, à la place de l'icône
	// LongPress est l'identifiant d'un autre bouton, déclenché par un appui long sur celui-ci.
	LongPress int  `json:"longPress,omitempty"`
	Hidden    bool `json:"hidden,omitempty"` // pas affiché : il ne sert qu'à l'appui long d'un autre
	// Cell place le bouton sur la grille du pavé. Un nouveau bouton peut naître à une place
	// choisie (glissé du tiroir du pavé) ; ensuite, seul le rangement du pavé la change
	// (voir Hub.ArrangeMacros) : modifier un bouton ne le déplace pas.
	Cell MacroCell `json:"cell,omitzero"`
	// Toggle est l'ancien format (deux positions ou impulsion), lu puis converti en Mode.
	Toggle bool `json:"toggle,omitempty"`
}

// MacroCell est la place d'un bouton sur la grille du pavé, en cases : colonne et rangée
// de son coin haut gauche, largeur et hauteur. La valeur nulle veut dire « pas encore
// rangé » : l'interface place alors le bouton à la suite des autres.
type MacroCell struct {
	X int `json:"x"`
	Y int `json:"y"`
	W int `json:"w"`
	H int `json:"h"`
}

// fits dit si la case tient dans la grille du pavé.
func (c MacroCell) fits() bool {
	return c.X >= 0 && c.Y >= 0 && c.W >= 1 && c.H >= 1 &&
		c.X+c.W <= macroGridColumns && c.Y+c.H <= macroGridRows
}

// overlaps dit si deux cases ont au moins un carreau en commun.
func (c MacroCell) overlaps(other MacroCell) bool {
	return c.X < other.X+other.W && other.X < c.X+c.W && c.Y < other.Y+other.H && other.Y < c.Y+c.H
}

// cellFree dit si aucun bouton rangé à la main sur cette page n'occupe la case. Un bouton
// rangé dans un dossier n'a plus de case à lui ; `leaving` désigne ceux que le dossier en
// train de naître va prendre : il peut se poser à la place de l'un d'eux.
func (c Config) cellFree(page string, cell MacroCell, leaving ...int) bool {
	for _, macro := range c.Macros {
		if _, inside := c.folderOf(macro.ID); inside || slices.Contains(leaving, macro.ID) {
			continue
		}
		if macro.Cell != (MacroCell{}) && c.macroPage(macro) == page && macro.Cell.overlaps(cell) {
			return false
		}
	}
	return true
}

// MacroPlacement range un bouton, désigné par son identifiant, dans une case de la grille.
type MacroPlacement struct {
	ID int `json:"id"`
	MacroCell
}

// normalizeMacro valide un bouton saisi par l'utilisateur et le met en forme.
func normalizeMacro(macro Macro) (Macro, error) {
	label, err := normalizeName(macro.Label)
	if err != nil {
		return macro, err
	}
	macro.Label = label
	if macro, err = normalizeMacroAction(macro); err != nil {
		return macro, err
	}
	if macro.Color != "" && !validColor(macro.Color) {
		return macro, fmt.Errorf("couleur inconnue : %q", macro.Color)
	}
	if macro.ColorOn != "" && !validColor(macro.ColorOn) {
		return macro, fmt.Errorf("couleur inconnue : %q", macro.ColorOn)
	}
	if !slices.Contains(macroDisplays, macro.Display) {
		return macro, fmt.Errorf("affichage inconnu : %q", macro.Display)
	}
	// Seule une coupure de voies a un état à écrire et un niveau à montrer.
	if macro.Display == displayLive && macro.Kind != macroKindMute {
		macro.Display = ""
	}
	if !slices.Contains(macroSizes, macro.Size) {
		return macro, fmt.Errorf("taille inconnue : %q", macro.Size)
	}
	if !slices.Contains(macroStyles, macro.Style) {
		return macro, fmt.Errorf("style inconnu : %q", macro.Style)
	}
	if !slices.Contains(macroShapes, macro.Shape) {
		return macro, fmt.Errorf("forme inconnue : %q", macro.Shape)
	}
	if macro.Icon, err = normalizeIcon(macro.Icon); err != nil {
		return macro, err
	}
	if macro.IconOn, err = normalizeIcon(macro.IconOn); err != nil {
		return macro, err
	}
	// Seul un bouton à deux positions ou maintenu s'allume : les autres n'ont qu'une icône.
	if macro.Mode == macroPulse {
		macro.IconOn = ""
	}
	if macro.Group = strings.TrimSpace(macro.Group); macro.Group != "" {
		if macro.Group, err = normalizeName(macro.Group); err != nil {
			return macro, fmt.Errorf("groupe : %w", err)
		}
	}
	if macro, err = normalizeShowIf(macro); err != nil {
		return macro, err
	}
	// Un bouton maintenu agit dès que le doigt se pose : rien à confirmer, et pas d'appui
	// long possible. Un titre n'agit pas du tout.
	passive := isPassiveKind(macro.Kind)
	macro.Confirm = macro.Confirm && macro.Mode != macroHold && !passive
	if macro.Mode == macroHold || passive || macro.LongPress < 0 {
		macro.LongPress = 0
	}
	if passive {
		macro.Hidden = false
	}
	// Un titre ou une case en direct n'a pas l'allure d'un bouton : ni style ni forme.
	if passive && macro.Kind != macroKindFolder && macro.Kind != macroKindRest {
		macro.Style, macro.Shape = "", ""
	}
	if macro.Image != "" && !imageIDPattern.MatchString(macro.Image) {
		return macro, errors.New("image invalide")
	}
	macro.Toggle = false
	macro.Cell = MacroCell{}
	return macro, nil
}

// isPassiveKind reconnaît ce qui ne se presse pas comme un bouton : un titre, une case en
// direct, un curseur, une tuile de voie, et ce qui n'agit que sur la tablette : le dossier,
// qui déplie ses boutons, et l'écran de repos.
func isPassiveKind(kind string) bool {
	return slices.Contains([]string{macroKindLabel, macroKindValue, macroKindFader, macroKindStrip, macroKindFolder, macroKindRest, macroKindMixer, macroKindChoice}, kind)
}

// normalizeMacroAction valide ce que fait le bouton et efface les champs que son action
// n'utilise pas. Une action de Régie impose son mode : la coupure de voies a deux
// positions, les autres sont des impulsions.
func normalizeMacroAction(macro Macro) (Macro, error) {
	action := Macro{Kind: macro.Kind}
	var err error
	switch macro.Kind {
	case macroKindButton:
		if macro.Index < 0 || macro.Index > maxMacroIndex {
			return macro, fmt.Errorf("numéro de bouton hors limites : %d", macro.Index)
		}
		if !slices.Contains([]string{macroPulse, macroToggle, macroHold}, macro.Mode) {
			return macro, fmt.Errorf("type de bouton inconnu : %q", macro.Mode)
		}
		action.Index, action.Mode = macro.Index, macro.Mode
	case macroKindScene:
		if action.Scene, err = normalizeName(macro.Scene); err != nil {
			return macro, fmt.Errorf("scène : %w", err)
		}
		action.Mode = macroPulse
	case macroKindMute, macroKindGain, macroKindStep:
		if action.Channels, err = normalizeChannels(macro.Channels); err != nil {
			return macro, err
		}
		if macro.Kind == macroKindStep {
			step := math.Round(macro.Step/stepGrain) * stepGrain
			if math.IsNaN(step) || step == 0 || math.Abs(step) > maxMacroStep {
				return macro, fmt.Errorf("cran hors limites : %v dB", macro.Step)
			}
			action.Step, action.Mode = step, macroPulse
			break
		}
		// Une coupure a deux positions, ou dure le temps de l'appui (bouton « tousser »).
		action.Mode = macroToggle
		if macro.Kind == macroKindMute && macro.Mode == macroHold {
			action.Mode, action.Invert = macroHold, macro.Invert
		}
		if macro.Kind == macroKindGain {
			if math.IsNaN(macro.Gain) || macro.Gain < GainMin || macro.Gain > GainMax {
				return macro, fmt.Errorf("niveau hors limites : %v dB", macro.Gain)
			}
			action.Gain, action.Mode = math.Round(macro.Gain*10)/10, macroPulse
		}
	case macroKindApp:
		// L'identifiant n'est qu'une clé : à l'ouverture, il doit correspondre à un
		// raccourci que le PC trouve lui-même dans son menu Démarrer.
		if macro.App == "" || len(macro.App) > maxAppIDLen || strings.ContainsFunc(macro.App, unicode.IsControl) {
			return macro, errors.New("application à ouvrir manquante ou invalide")
		}
		action.App, action.Mode = macro.App, macroPulse
	case macroKindRoute:
		if action.Channels, err = normalizeChannels(macro.Channels); err != nil {
			return macro, err
		}
		if len(action.Channels) != 1 || action.Channels[0].Target != "strip" {
			return macro, errors.New("un lien part d'une seule entrée")
		}
		// Le nom est celui d'une sortie de Voicemeeter ; celles de l'édition en cours sont
		// vérifiées à l'appui.
		if !routeNamePattern.MatchString(macro.Route) {
			return macro, fmt.Errorf("sortie inconnue : %q", macro.Route)
		}
		action.Route, action.Mode = macro.Route, macroToggle
	case macroKindMedia:
		if !slices.Contains(mediaKeyNames, macro.Media) {
			return macro, fmt.Errorf("touche multimédia inconnue : %q", macro.Media)
		}
		action.Media, action.Mode = macro.Media, macroPulse
	case macroKindLabel:
		action.Mode = macroPulse
	case macroKindValue:
		if !slices.Contains([]string{valuePlaying, valueLevel, valueSystem, valueScene}, macro.Value) {
			return macro, fmt.Errorf("valeur à afficher inconnue : %q", macro.Value)
		}
		if macro.Value == valueLevel {
			if action.Channels, err = normalizeChannels(macro.Channels); err != nil {
				return macro, err
			}
			if len(action.Channels) != 1 {
				return macro, errors.New("une case de niveau montre une seule voie")
			}
		}
		action.Value, action.Mode = macro.Value, macroPulse
	case macroKindFader:
		// Le curseur règle une voie, la luminosité d'une lumière, ou une application désignée
		// par le nom de son programme : ce nom ne sert qu'à la retrouver dans le mélangeur de Windows.
		if macro.Light != "" {
			if !lightRefPattern.MatchString(macro.Light) {
				return macro, errors.New("lumière à régler invalide")
			}
			action.Light = macro.Light
			// Le curseur d'une lumière règle sa luminosité, ou la température de son blanc.
			if macro.Value == valueWarmth {
				action.Value = valueWarmth
			}
		} else if macro.Sound != "" {
			if !appSoundPattern.MatchString(macro.Sound) {
				return macro, fmt.Errorf("application inconnue : %q", macro.Sound)
			}
			action.Sound = macro.Sound
		} else {
			if action.Channels, err = normalizeChannels(macro.Channels); err != nil {
				return macro, err
			}
			if len(action.Channels) != 1 {
				return macro, errors.New("un curseur règle une seule voie")
			}
		}
		action.Mode = macroPulse
	case macroKindStrip:
		// La tuile ne désigne que sa voie : niveau et coupure passent par les mêmes
		// commandes que la console.
		if action.Channels, err = normalizeChannels(macro.Channels); err != nil {
			return macro, err
		}
		if len(action.Channels) != 1 {
			return macro, errors.New("une tuile montre une seule voie")
		}
		action.Mode = macroPulse
	case macroKindMixer:
		// La tuile ne désigne que ses voies : niveaux et coupures passent par les mêmes
		// commandes que la console.
		if action.Channels, err = normalizeChannels(macro.Channels); err != nil {
			return macro, err
		}
		if len(action.Channels) > maxMixerChannels {
			return macro, fmt.Errorf("%d voies au plus dans une tuile de mixage", maxMixerChannels)
		}
		action.Mode = macroPulse
	case macroKindChoice:
		// Le sélecteur ne désigne que ses voies : la tablette ouvre celle qu'on touche et
		// coupe les autres, par les commandes de la console.
		if action.Channels, err = normalizeChannels(macro.Channels); err != nil {
			return macro, err
		}
		if count := len(action.Channels); count < minChoiceChannels || count > maxChoiceChannels {
			return macro, fmt.Errorf("un sélecteur choisit entre %d à %d voies", minChoiceChannels, maxChoiceChannels)
		}
		action.Mode = macroPulse
	case macroKindFolder:
		if action.Items, err = normalizeFolderItems(macro.Items); err != nil {
			return macro, err
		}
		action.Mode = macroPulse
	case macroKindRest:
		action.Mode = macroPulse
	case macroKindLight:
		// Le bouton ne désigne la lumière que par l'identifiant que le pont lui a donné.
		if !lightRefPattern.MatchString(macro.Light) {
			return macro, errors.New("lumière à commander manquante ou invalide")
		}
		action.Light, action.Mode = macro.Light, macroToggle
		if !slices.Contains([]string{"", lightModeOn, lightModeOff}, macro.LightMode) {
			return macro, fmt.Errorf("façon d'allumer inconnue : %q", macro.LightMode)
		}
		if action.LightMode = macro.LightMode; action.LightMode != "" {
			action.Mode = macroPulse
		}
		if action.Fade, err = normalizeFade(macro.Fade); err != nil {
			return macro, err
		}
		// Ce qu'on donne à la lumière en l'allumant n'a pas de sens pour un bouton qui éteint.
		if action.LightMode != lightModeOff {
			action.Level, action.Tint, action.Warmth = macro.Level, macro.Tint, macro.Warmth
		}
		lit := true
		change := LightChange{On: &lit, Color: action.Tint, Mirek: action.Warmth}
		if action.Level != 0 {
			change.Brightness = &action.Level
		}
		if err := change.check(); err != nil {
			return macro, err
		}
	case macroKindGlow:
		if !lightScenePattern.MatchString(macro.Glow) {
			return macro, errors.New("scène de lumières manquante ou invalide")
		}
		action.Glow, action.Mode = macro.Glow, macroPulse
		if action.Fade, err = normalizeFade(macro.Fade); err != nil {
			return macro, err
		}
		action.Level, action.Lively = macro.Level, macro.Lively
		if err := (SceneRecall{Brightness: action.Level}).check(); err != nil {
			return macro, err
		}
	case macroKindDim:
		if !lightRefPattern.MatchString(macro.Light) {
			return macro, errors.New("lumière à régler manquante ou invalide")
		}
		limit := maxBrightness
		switch macro.Shift {
		case shiftBrighter, shiftDarker:
		case shiftWarmer, shiftCooler:
			limit = maxMirekStep
		default:
			return macro, fmt.Errorf("sens du cran inconnu : %q", macro.Shift)
		}
		if macro.Level < 1 || macro.Level > limit {
			return macro, fmt.Errorf("cran hors limites : %d", macro.Level)
		}
		action.Light, action.Shift, action.Level, action.Mode = macro.Light, macro.Shift, macro.Level, macroPulse
		if action.Fade, err = normalizeFade(macro.Fade); err != nil {
			return macro, err
		}
	case macroKindEffect:
		// Un effet se joue sur une lampe : une pièce ne sait pas en lancer.
		if !strings.HasPrefix(macro.Light, lightRefLight) || !lightRefPattern.MatchString(macro.Light) {
			return macro, errors.New("lampe de l'effet manquante ou invalide")
		}
		if !slices.Contains(lightEffects, macro.Effect) {
			return macro, fmt.Errorf("effet inconnu : %q", macro.Effect)
		}
		action.Light, action.Effect, action.Mode = macro.Light, macro.Effect, macroToggle
	case macroKindFlash:
		if !lightRefPattern.MatchString(macro.Light) {
			return macro, errors.New("lumière à faire clignoter manquante ou invalide")
		}
		action.Light, action.Last, action.Mode = macro.Light, macro.Last, macroPulse
		// Un seul battement se fait dans la couleur de la lampe.
		if action.Last != 0 {
			action.Tint, action.Tint2 = macro.Tint, macro.Tint2
			if action.Tint == "" {
				action.Tint, action.Tint2 = action.Tint2, ""
			}
		}
		if err := (LightChange{Flash: flashOf(action)}).check(); err != nil {
			return macro, err
		}
	default:
		return macro, fmt.Errorf("action inconnue : %q", macro.Kind)
	}
	macro.Kind, macro.Index, macro.Mode = action.Kind, action.Index, action.Mode
	macro.Scene, macro.Channels, macro.Gain, macro.App = action.Scene, action.Channels, action.Gain, action.App
	macro.Step = action.Step
	macro.Route, macro.Media, macro.Invert = action.Route, action.Media, action.Invert
	macro.Value, macro.Sound, macro.Items = action.Value, action.Sound, action.Items
	macro.Light, macro.Glow = action.Light, action.Glow
	macro.LightMode, macro.Level, macro.Tint, macro.Tint2 = action.LightMode, action.Level, action.Tint, action.Tint2
	macro.Warmth, macro.Fade, macro.Shift = action.Warmth, action.Fade, action.Shift
	macro.Effect, macro.Lively, macro.Last = action.Effect, action.Lively, action.Last
	return macro, nil
}

// Façons d'agir d'un bouton de lumière, et sens d'un cran.
const (
	lightModeOn  = "on"
	lightModeOff = "off"

	shiftBrighter = "brighter"
	shiftDarker   = "darker"
	shiftWarmer   = "warmer"
	shiftCooler   = "cooler"
)

// normalizeFade valide la durée d'un fondu, en secondes, au dixième.
func normalizeFade(seconds float64) (float64, error) {
	if math.IsNaN(seconds) || seconds < 0 || seconds > maxLightFade.Seconds() {
		return 0, fmt.Errorf("fondu hors limites : %v s", seconds)
	}
	return math.Round(seconds*10) / 10, nil
}

// fadeOf rend le fondu d'un bouton.
func fadeOf(macro Macro) time.Duration {
	return time.Duration(macro.Fade * float64(time.Second))
}

// flashOf rend le clignotement que demande un bouton.
func flashOf(macro Macro) *LightFlash {
	flash := &LightFlash{Seconds: macro.Last}
	for _, color := range []string{macro.Tint, macro.Tint2} {
		if color != "" {
			flash.Colors = append(flash.Colors, color)
		}
	}
	return flash
}

// lightChangeOf traduit l'appui sur un bouton de lumière en commande pour le pont. `on`
// est la position demandée à un bouton à deux positions.
func lightChangeOf(macro Macro, on bool) LightChange {
	change := LightChange{Fade: fadeOf(macro)}
	switch macro.Kind {
	case macroKindLight:
		lit := macro.LightMode == lightModeOn || (macro.LightMode == "" && on)
		change.On = &lit
		if lit {
			change.Color, change.Mirek = macro.Tint, macro.Warmth
			if macro.Level != 0 {
				level := macro.Level
				change.Brightness = &level
			}
		}
	case macroKindDim:
		switch macro.Shift {
		case shiftBrighter:
			change.Brighter = macro.Level
		case shiftDarker:
			change.Brighter = -macro.Level
		case shiftWarmer:
			change.Warmer = macro.Level
		case shiftCooler:
			change.Warmer = -macro.Level
		}
	case macroKindEffect:
		change.Effect = effectNone
		if on {
			lit := true
			change.Effect, change.On = macro.Effect, &lit
		}
	case macroKindFlash:
		change.Flash = flashOf(macro)
	}
	return change
}

// migrateMacros met à niveau les boutons enregistrés par une version antérieure, qui ne
// connaissait ni identifiant ni mode.
func migrateMacros(macros []Macro) []Macro {
	next := 1
	for _, macro := range macros {
		next = max(next, macro.ID+1)
	}
	for i := range macros {
		if macros[i].ID == 0 {
			macros[i].ID = next
			next++
		}
		if macros[i].Mode == "" {
			macros[i].Mode = macroPulse
			if macros[i].Toggle {
				macros[i].Mode = macroToggle
			}
		}
		macros[i].Toggle = false
	}
	return macros
}

// routeNamePattern décrit le nom d'une sortie de Voicemeeter, toutes éditions confondues.
var routeNamePattern = regexp.MustCompile(`^[AB][1-5]$`)

// normalizeChannelLabel met en forme le nom donné à une voie. Vide, la voie reprend son
// nom d'origine.
func normalizeChannelLabel(label string) (string, error) {
	label = strings.TrimSpace(label)
	if utf8.RuneCountInString(label) > maxChannelLabelLen || strings.ContainsFunc(label, unicode.IsControl) {
		return "", errors.New("nom de voie invalide")
	}
	return label, nil
}

// normalizeIcon valide une icône : le nom d'une icône de Régie, ou un émoji.
func normalizeIcon(icon string) (string, error) {
	icon = strings.TrimSpace(icon)
	if name, named := strings.CutPrefix(icon, iconNamePrefix); named {
		if !iconNamePattern.MatchString(name) {
			return "", errors.New("icône invalide")
		}
		return icon, nil
	}
	if utf8.RuneCountInString(icon) > maxMacroIconLen || strings.ContainsFunc(icon, unicode.IsControl) {
		return "", errors.New("icône invalide")
	}
	return icon, nil
}

// withIcon pose l'icône d'une voie, ou la retire (icône vide).
func withIcon(icons map[int]string, index int, icon string) (map[int]string, error) {
	if index < 0 || index >= maxChannels {
		return nil, fmt.Errorf("index de voie hors limites : %d", index)
	}
	icon, err := normalizeIcon(icon)
	if err != nil {
		return nil, err
	}
	updated := maps.Clone(icons)
	if updated == nil {
		updated = map[int]string{}
	}
	if icon == "" {
		delete(updated, index)
	} else {
		updated[index] = icon
	}
	return updated, nil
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
	StripIcons   map[int]string `json:"stripIcons,omitempty"` // icône affichée devant le nom d'une voie
	BusIcons     map[int]string `json:"busIcons,omitempty"`
	Scenes       []Scene        `json:"scenes"`
	Presets      []Preset       `json:"presets,omitempty"` // effets enregistrés depuis une voie
	Macros       []Macro        `json:"macros"`
	MacroPages   []string       `json:"macroPages,omitempty"`  // pages du pavé ; vide : une seule grille
	ActiveScene  string         `json:"activeScene,omitempty"` // dernière scène rappelée ou enregistrée
	// Palette de chaque page, par son nom ; la première page se note par une clé vide,
	// comme pour les boutons. Une page absente garde les couleurs d'origine.
	MacroPalettes map[string]string `json:"macroPalettes,omitempty"`
	// Volume choisi dans Régie pour une application, par programme (spotify.exe) : il lui
	// est remis quand elle revient dans le mélangeur de Windows.
	AppVolumes map[string]float64 `json:"appVolumes,omitempty"`
	// Lampe témoin du micro ; sans lampe choisie, pas de témoin.
	MicLight MicLight `json:"micLight,omitzero"`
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

// directory rend le dossier des données, ou une chaîne vide quand rien n'est enregistré
// (mode démo, tests).
func (s ConfigStore) directory() string {
	if s.path == "" {
		return ""
	}
	return filepath.Dir(s.path)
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
	config.Macros = migrateMacros(config.Macros)
	config.AppVolumes = keptAppVolumes(config.AppVolumes)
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

// macroPosition donne le rang du bouton portant cet identifiant, ou -1.
func (c Config) macroPosition(id int) int {
	return slices.IndexFunc(c.Macros, func(macro Macro) bool { return macro.ID == id })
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
		scene.Strips = append(scene.Strips, SceneChannel{
			Gain: strip.Gain, Mute: strip.Mute, Routes: slices.Clone(strip.Routes), RouteGains: slices.Clone(strip.RouteGains),
			Sends: slices.Clone(strip.Sends), Controls: maps.Clone(strip.Controls),
		})
	}
	for _, bus := range state.Buses {
		scene.Buses = append(scene.Buses, SceneChannel{Gain: bus.Gain, Mute: bus.Mute, Returns: slices.Clone(bus.Returns), Controls: maps.Clone(bus.Controls)})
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
	// Les niveaux d'effet suivent l'ordre des effets de l'édition en cours.
	writeEffects := func(prefix string, index int, levels []float64, param func(EffectSpec) string) {
		for j, level := range levels[:min(len(levels), len(layout.Effects))] {
			fmt.Fprintf(&script, "%s[%d].%s=%.1f;", prefix, index, param(layout.Effects[j]), min(EffectLevelMax, max(0, level)))
		}
	}
	// Seuls les traitements que la voie possède dans cette édition sont rappelés, dans
	// l'ordre de leur liste pour que le script soit toujours le même.
	writeControls := func(specs []ControlSpec, index, physical int, values map[string]float64) {
		for _, spec := range specs {
			if value, saved := values[spec.Key]; saved && spec.fits(index, physical) {
				script.WriteString(spec.script(index, value))
			}
		}
	}
	for i, strip := range s.Strips[:min(len(s.Strips), len(layout.stripNames()))] {
		write("Strip", i, strip)
		if layout.RouteGains {
			for j, gain := range strip.RouteGains[:min(len(strip.RouteGains), len(layout.Routes))] {
				fmt.Fprintf(&script, "%s=%.1f;", routeGainParam(i, j), min(GainMax, max(GainMin, gain)))
			}
		}
		writeControls(layout.StripControls, i, len(layout.PhysicalStrips), strip.Controls)
		for j, enabled := range strip.Routes[:min(len(strip.Routes), len(layout.Routes))] {
			fmt.Fprintf(&script, "Strip[%d].%s=%d;", i, layout.Routes[j], bit(enabled))
		}
		if layout.sendsFrom(i) {
			writeEffects("Strip", i, strip.Sends, sendParam)
		}
	}
	for i, bus := range s.Buses[:min(len(s.Buses), len(layout.busNames()))] {
		write("Bus", i, bus)
		writeEffects("Bus", i, bus.Returns, returnParam)
		writeControls(layout.BusControls, i, len(layout.PhysicalBuses), bus.Controls)
	}
	return script.String()
}
