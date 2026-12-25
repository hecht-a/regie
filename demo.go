package main

import (
	"bytes"
	"fmt"
	"image"
	"image/color"
	"image/png"
	"math"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"
)

var demoMacroInstruction = regexp.MustCompile(`^Command\.Button\[(\d+)\]\.State=([01])$`)

// Une instruction de réglage : le nom du paramètre, puis sa valeur. Seuls les paramètres
// que la démo possède sont acceptés (voir Run).
var demoInstruction = regexp.MustCompile(`^((?:Strip|Bus)\[\d+\]\.\w+(?:\.\w+|\[\d+\])?|(?:Strip|Bus)\[\d+\]\.EQ\.channel\[\d+\]\.cell\[\d+\]\.\w+|Option\.delay\[\d+\]|Fx\.\w+\.On)=(-?\d+(?:\.\d+)?)$`)

// Le mode d'une sortie : en choisir un éteint les autres, comme dans Voicemeeter.
var demoBusMode = regexp.MustCompile(`^(Bus\[\d+\]\.mode\.)\w+$`)

// demoLauncher simule le menu Démarrer : il n'ouvre rien et retient ce qu'on lui demande.
type demoLauncher struct {
	mu       sync.Mutex
	launched []string
}

var demoApps = []App{
	{ID: "demo:Bloc-notes.lnk", Name: "Bloc-notes"},
	{ID: "demo:Discord.lnk", Name: "Discord"},
	{ID: "demo:Jeux/Echecs.url", Name: "Échecs"},
	{ID: "demo:Navigateur.lnk", Name: "Navigateur"},
	{ID: "demo:OBS Studio.lnk", Name: "OBS Studio"},
	{ID: "demo:Spotify.lnk", Name: "Spotify"},
}

var demoIconColors = []color.NRGBA{{0x4c, 0x9a, 0xff, 0xff}, {0x58, 0x65, 0xf2, 0xff}, {0xe0, 0xb0, 0x20, 0xff}, {0xf2, 0x7a, 0x30, 0xff}, {0x30, 0x34, 0x3c, 0xff}, {0x1e, 0xd7, 0x60, 0xff}}

func (d *demoLauncher) Apps() ([]App, error) { return demoApps, nil }

func (d *demoLauncher) Launch(id string) error {
	if !slices.ContainsFunc(demoApps, func(app App) bool { return app.ID == id }) {
		return ErrUnknownApp
	}
	d.mu.Lock()
	defer d.mu.Unlock()
	d.launched = append(d.launched, id)
	return nil
}

// Icon dessine une pastille de couleur, différente pour chaque application.
func (d *demoLauncher) Icon(id string) ([]byte, error) {
	position := slices.IndexFunc(demoApps, func(app App) bool { return app.ID == id })
	if position < 0 {
		return nil, ErrUnknownApp
	}
	const size, radius = 96, 44
	picture := image.NewNRGBA(image.Rect(0, 0, size, size))
	for y := range size {
		for x := range size {
			if dx, dy := x-size/2, y-size/2; dx*dx+dy*dy <= radius*radius {
				picture.SetNRGBA(x, y, demoIconColors[position%len(demoIconColors)])
			}
		}
	}
	var encoded bytes.Buffer
	err := png.Encode(&encoded, picture)
	return encoded.Bytes(), err
}

// demoRemote simule un Voicemeeter Potato : il sert au mode --demo et aux tests.
type demoRemote struct {
	values   map[string]float32
	labels   map[string]string
	dirty    bool
	started  time.Time
	restarts int // redémarrages du moteur audio demandés

	macros     map[int]bool // boutons macro enfoncés
	macroDirty bool
	macroLog   []string // historique des appuis, pour les tests
	appLog     []string // réglages de volume par application reçus, pour les tests
}

// Un réglage de volume par application : le seul paramètre dont la valeur porte un nom.
var demoAppInstruction = regexp.MustCompile(`Strip\[(\d+)\]\.App(Gain|Mute)=\("([^"]*)", (\d+(?:\.\d+)?)\);`)

// Périphériques d'un PC imaginaire, tels que Voicemeeter les énumère : le même sous
// plusieurs pilotes.
var (
	demoInputDevices = []Device{
		{Driver: driverMME, Name: "Microphone (USB Audio)"}, {Driver: driverWDM, Name: "Microphone (USB Audio)"}, {Driver: driverKS, Name: "Microphone (USB Audio)"},
		{Driver: driverMME, Name: "Entrée ligne (Carte son)"}, {Driver: driverWDM, Name: "Entrée ligne (Carte son)"},
		{Driver: driverWDM, Name: "Webcam HD"},
	}
	demoOutputDevices = []Device{
		{Driver: driverMME, Name: "Casque (USB Audio)"}, {Driver: driverWDM, Name: "Casque (USB Audio)"}, {Driver: driverKS, Name: "Casque (USB Audio)"},
		{Driver: driverMME, Name: "Haut-parleurs (Carte son)"}, {Driver: driverWDM, Name: "Haut-parleurs (Carte son)"},
		{Driver: driverWDM, Name: "Écran (HDMI)"},
		{Driver: driverASIO, Name: "ASIO Carte son"},
	}
	demoDeviceParam = regexp.MustCompile(`^((?:Strip|Bus)\[\d+\])\.device\.(?:wdm|mme|ks|asio)$`)
)

func (d *demoRemote) Devices(output bool) ([]Device, error) {
	if output {
		return demoOutputDevices, nil
	}
	return demoInputDevices, nil
}

func newDemoRemote() *demoRemote { return newDemoRemoteOf(KindPotato) }

// newDemoRemoteOf simule une autre édition : les voies et les réglages qu'elle n'a pas manquent.
func newDemoRemoteOf(kind Kind) *demoRemote {
	demo := &demoRemote{values: map[string]float32{}, labels: map[string]string{}, dirty: true, started: time.Now(), macros: map[int]bool{}}
	layout := layouts[kind]
	stripLabels := []string{"Micro", "Guitare", "", "", "Console", "Musique", "Discord", "Jeu"}
	stripGains := []float32{0, -6, 0, 0, -12, -18.5, -3, -9}
	for i := range layout.stripNames() {
		prefix := fmt.Sprintf("Strip[%d]", i)
		demo.values[prefix+".Gain"], demo.values[prefix+".Mute"], demo.values[prefix+".Solo"] = stripGains[i], 0, 0
		demo.labels[prefix+".Label"] = stripLabels[i]
		for _, route := range layout.Routes {
			demo.values[prefix+"."+route] = 0
		}
		demo.values[prefix+".A1"] = 1 // tout part vers le casque
		if layout.sendsFrom(i) {
			for _, effect := range layout.Effects {
				demo.values[prefix+"."+effect.Send] = 0
			}
		}
	}
	// Les voies matérielles sont branchées sur un périphérique ; deux entrées restent libres.
	for i := range layout.PhysicalStrips {
		demo.labels[fmt.Sprintf("Strip[%d].device.name", i)] = ""
	}
	for i := range layout.PhysicalBuses {
		demo.labels[fmt.Sprintf("Bus[%d].device.name", i)] = ""
	}
	demo.labels["Strip[0].device.name"], demo.labels["Strip[1].device.name"] = "Microphone (USB Audio)", "Entrée ligne (Carte son)"
	demo.labels["Bus[0].device.name"], demo.labels["Bus[1].device.name"] = "Casque (USB Audio)", "Haut-parleurs (Carte son)"
	demo.values["Strip[4].Mute"] = 1
	demo.values["Strip[0].B1"], demo.values["Strip[5].A2"], demo.values["Strip[7].B2"] = 1, 1, 1
	for i := range layout.busNames() {
		prefix := fmt.Sprintf("Bus[%d]", i)
		demo.values[prefix+".Gain"], demo.values[prefix+".Mute"] = 0, 0
		demo.labels[prefix+".Label"] = ""
		for _, effect := range layout.Effects {
			demo.values[prefix+"."+effect.Return] = 0
		}
	}
	// Un peu de réverbération sur le micro et la guitare, reprise au casque et dans le stream.
	demo.values["Fx.Reverb.On"], demo.values["Fx.Delay.On"] = 1, 0
	demo.values["Strip[0].Reverb"], demo.values["Strip[1].Reverb"], demo.values["Strip[1].Delay"] = 4, 6, 3
	demo.values["Bus[0].ReturnReverb"], demo.values["Bus[5].ReturnReverb"], demo.values["Bus[0].ReturnDelay"] = 5, 3.5, 4
	demo.labels["Bus[0].Label"], demo.labels["Bus[1].Label"], demo.labels["Bus[5].Label"] = "Casque", "Enceintes", "Stream"
	demo.seedControls(layout)
	demo.values["Bus[1].Gain"] = -20
	return demo
}

// seedControls met chaque traitement au neutre, puis en règle quelques-uns pour que la vue
// des liens ait quelque chose à montrer : voix traitée, musique limitée, casque égalisé.
func (d *demoRemote) seedControls(layout Layout) {
	neutral := map[string]float32{"limit": 12}
	seed := func(target string) {
		specs, count, physical, _ := layout.controls(target)
		for index := range count {
			for _, spec := range specs {
				if !spec.fits(index, physical) {
					continue
				}
				for rank, param := range spec.params(index) {
					d.values[param] = neutral[spec.Key]
					if len(spec.Choices) > 0 {
						d.values[param] = float32(bit(rank == 0))
					}
				}
			}
		}
	}
	seed("strip")
	seed("bus")
	for strip := range layout.stripNames() {
		for bus := range layout.Routes {
			d.values[routeGainParam(strip, bus)] = 0
		}
	}
	d.seedEQ(layout)
	for param, value := range map[string]float32{
		"Strip[0].Gate": 3, "Strip[0].Comp": 4.5, "Strip[0].Denoiser": 2,
		"Strip[1].Comp": 2, "Strip[1].EQ.on": 1,
		"Strip[5].EQGain1": 3, "Strip[5].EQGain3": -2, "Strip[5].Limit": -3,
		"Bus[0].EQ.on": 1, "Bus[1].Limit": -3, "Bus[5].Limit": -1,
		routeGainParam(0, 0): -6, routeGainParam(5, 0): -12,
	} {
		if _, known := d.values[param]; known {
			d.values[param] = value
		}
	}
}

// seedEQ donne six bandes à plat à chaque voie qui a un égaliseur, puis creuse un peu
// celui de la guitare pour que sa courbe ait une forme.
func (d *demoRemote) seedEQ(layout Layout) {
	frequencies := []float32{60, 150, 400, 1000, 3000, 8000}
	for _, target := range []string{"strip", "bus"} {
		_, count, _, _ := layout.controls(target)
		for index := range count {
			prefix, channels, err := layout.eqPrefix(target, index)
			if err != nil {
				continue
			}
			for channel := range channels {
				for k, frequency := range frequencies {
					for field, value := range map[string]float32{"on": 1, "type": 0, "f": frequency, "gain": 0, "q": 3} {
						d.values[eqCellParam(prefix, channel, k, field)] = value
					}
				}
			}
		}
	}
	for channel := range eqStripChannels {
		for k, gain := range map[int]float32{0: -4, 2: 3, 4: 5} {
			// Une édition sans égaliseur d'entrée n'a pas ces paramètres : on n'en crée pas.
			if param := eqCellParam("Strip[1].EQ", channel, k, "gain"); d.has(param) {
				d.values[param] = gain
			}
		}
	}
}

func (d *demoRemote) has(param string) bool {
	_, known := d.values[param]
	return known
}

func (d *demoRemote) Login() error        { return nil }
func (d *demoRemote) Logout()             {}
func (d *demoRemote) Kind() (Kind, error) { return KindPotato, nil }

func (d *demoRemote) Dirty() (bool, error) {
	dirty := d.dirty
	d.dirty = false
	return dirty, nil
}

func (d *demoRemote) MacroDirty() (bool, error) {
	dirty := d.macroDirty
	d.macroDirty = false
	return dirty, nil
}

func (d *demoRemote) MacroStatus(button int) (bool, error) { return d.macros[button], nil }

func (d *demoRemote) Float(param string) (float32, error) {
	value, known := d.values[param]
	if !known {
		return 0, fmt.Errorf("paramètre inconnu : %s", param)
	}
	return value, nil
}

func (d *demoRemote) String(param string) (string, error) {
	label, known := d.labels[param]
	if !known {
		return "", fmt.Errorf("paramètre inconnu : %s", param)
	}
	return label, nil
}

// Level fabrique un signal qui respire, atténué par le gain. Comme dans Voicemeeter, le
// mute d'un bus le fait taire, mais celui d'une entrée ne coupe pas sa mesure de niveau.
func (d *demoRemote) Level(levelType LevelType, channel int) (float32, error) {
	prefix := fmt.Sprintf("Bus[%d]", channel/busChannels)
	isInput := levelType == LevelPostFaderInput
	if isInput {
		physical := len(layouts[KindPotato].PhysicalStrips) * physicalStripChannels
		index := channel / physicalStripChannels
		if channel >= physical {
			index = len(layouts[KindPotato].PhysicalStrips) + (channel-physical)/virtualStripChannels
		}
		prefix = fmt.Sprintf("Strip[%d]", index)
	}
	if !isInput && d.values[prefix+".Mute"] != 0 {
		return 0, nil
	}
	elapsed := time.Since(d.started).Seconds()
	seed := float64(len(prefix)*7 + int(prefix[len(prefix)-2]))
	wave := 0.5 + 0.5*math.Sin(elapsed*(1.3+math.Mod(seed, 5)*0.4)+seed)
	amplitude := 0.05 + 0.45*wave*wave
	return float32(amplitude * math.Pow(10, float64(d.values[prefix+".Gain"])/20)), nil
}

func (d *demoRemote) SetString(param, value string) error {
	// Brancher un périphérique s'écrit par pilote, et se relit sous un seul nom.
	if device := demoDeviceParam.FindStringSubmatch(param); device != nil {
		param = device[1] + ".device.name"
	}
	if _, known := d.labels[param]; !known {
		return fmt.Errorf("paramètre inconnu : %s", param)
	}
	d.labels[param] = value
	d.dirty = true
	return nil
}

func (d *demoRemote) Run(script string) error {
	// Les réglages par application contiennent une virgule : on les retire avant de
	// découper le reste du script.
	for _, app := range demoAppInstruction.FindAllStringSubmatch(script, -1) {
		d.appLog = append(d.appLog, fmt.Sprintf("%s:%s:%s=%s", app[1], app[3], app[2], app[4]))
	}
	script = demoAppInstruction.ReplaceAllString(script, "")
	for _, instruction := range strings.FieldsFunc(script, func(r rune) bool { return r == ';' || r == ',' || r == '\n' }) {
		if strings.TrimSpace(instruction) == strings.TrimSuffix(restartEngineScript, ";") {
			d.restarts++
			continue
		}
		if macro := demoMacroInstruction.FindStringSubmatch(strings.TrimSpace(instruction)); macro != nil {
			button, _ := strconv.Atoi(macro[1])
			d.macros[button] = macro[2] == "1"
			d.macroDirty = true
			d.macroLog = append(d.macroLog, macro[1]+"="+macro[2])
			continue
		}
		match := demoInstruction.FindStringSubmatch(strings.TrimSpace(instruction))
		if match == nil {
			return fmt.Errorf("instruction refusée : %q", instruction)
		}
		param := match[1]
		if _, known := d.values[param]; !known {
			return fmt.Errorf("paramètre inconnu : %s", param)
		}
		value, err := strconv.ParseFloat(match[2], 32)
		if err != nil {
			return err
		}
		if mode := demoBusMode.FindStringSubmatch(param); mode != nil && value != 0 {
			for other := range d.values {
				if strings.HasPrefix(other, mode[1]) {
					d.values[other] = 0
				}
			}
		}
		d.values[param] = float32(value)
		d.dirty = true
	}
	return nil
}
