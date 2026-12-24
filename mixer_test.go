package main

import (
	"math"
	"slices"
	"strings"
	"testing"
)

func TestCommandScript(t *testing.T) {
	layout := layouts[KindPotato]
	cases := []struct {
		name    string
		command Command
		want    string
	}{
		{"gain d'un strip", Command{Target: "strip", Index: 0, Param: "gain", Value: -12.34}, "Strip[0].Gain=-12.3;"},
		{"gain borné en haut", Command{Target: "strip", Index: 7, Param: "gain", Value: 40}, "Strip[7].Gain=12.0;"},
		{"gain borné en bas", Command{Target: "bus", Index: 2, Param: "gain", Value: -200}, "Bus[2].Gain=-60.0;"},
		{"mute actif", Command{Target: "bus", Index: 7, Param: "mute", Value: 1}, "Bus[7].Mute=1;"},
		{"mute inactif", Command{Target: "strip", Index: 4, Param: "mute", Value: 0}, "Strip[4].Mute=0;"},
		{"solo", Command{Target: "strip", Index: 2, Param: "solo", Value: 1}, "Strip[2].Solo=1;"},
		{"envoi vers un bus", Command{Target: "strip", Index: 5, Param: "route", Route: "B2", Value: 1}, "Strip[5].B2=1;"},
		{"retrait d'un bus", Command{Target: "strip", Index: 0, Param: "route", Route: "A1", Value: 0}, "Strip[0].A1=0;"},
		{"envoi vers la réverbération", Command{Target: "strip", Index: 4, Param: "send", Effect: "reverb", Value: 4.26}, "Strip[4].Reverb=4.3;"},
		{"envoi borné en haut", Command{Target: "strip", Index: 0, Param: "send", Effect: "fx2", Value: 40}, "Strip[0].Fx2=10.0;"},
		{"envoi borné en bas", Command{Target: "strip", Index: 0, Param: "send", Effect: "delay", Value: -3}, "Strip[0].Delay=0.0;"},
		{"retour sur une sortie virtuelle", Command{Target: "bus", Index: 7, Param: "return", Effect: "fx1", Value: 5}, "Bus[7].ReturnFx1=5.0;"},
		{"effet interne allumé", Command{Target: "effect", Param: "on", Effect: "delay", Value: 1}, "Fx.Delay.On=1;"},
		{"effet interne éteint", Command{Target: "effect", Param: "on", Effect: "reverb", Value: 0}, "Fx.Reverb.On=0;"},
	}
	for _, test := range cases {
		t.Run(test.name, func(t *testing.T) {
			got, err := test.command.script(layout)
			if err != nil || got != test.want {
				t.Fatalf("script() = %q, %v ; attendu %q", got, err, test.want)
			}
		})
	}
}

func TestCommandScriptRejectsInvalidCommands(t *testing.T) {
	layout := layouts[KindPotato]
	cases := map[string]Command{
		"cible inconnue":          {Target: "macro", Param: "gain"},
		"index négatif":           {Target: "strip", Index: -1, Param: "gain"},
		"index trop grand":        {Target: "strip", Index: 8, Param: "gain"},
		"bus trop grand":          {Target: "bus", Index: 8, Param: "mute", Value: 1},
		"paramètre inconnu":       {Target: "strip", Param: "Label=\"x\";Strip[1].Gain"},
		"valeur non définie":      {Target: "strip", Param: "gain", Value: math.NaN()},
		"valeur infinie":          {Target: "strip", Param: "gain", Value: math.Inf(1)},
		"solo sur un bus":         {Target: "bus", Param: "solo", Value: 1},
		"routage d'un bus":        {Target: "bus", Param: "route", Route: "A1", Value: 1},
		"bus de routage forgé":    {Target: "strip", Param: "route", Route: "Gain=12;Strip[1].Mute", Value: 1},
		"bus d'une autre édition": {Target: "strip", Param: "route", Route: "A9", Value: 1},
		"effet inconnu":           {Target: "strip", Param: "send", Effect: "chorus", Value: 5},
		"effet forgé":             {Target: "strip", Param: "send", Effect: "Gain=12;Strip[1].Mute", Value: 5},
		"envoi sans effet":        {Target: "strip", Param: "send", Value: 5},
		"envoi d'une virtuelle":   {Target: "strip", Index: 5, Param: "send", Effect: "reverb", Value: 5},
		"envoi d'une sortie":      {Target: "bus", Param: "send", Effect: "reverb", Value: 5},
		"retour sur une entrée":   {Target: "strip", Param: "return", Effect: "reverb", Value: 5},
		"retour trop loin":        {Target: "bus", Index: 8, Param: "return", Effect: "reverb", Value: 5},
		"retour négatif":          {Target: "bus", Index: -1, Param: "return", Effect: "reverb", Value: 5},
		"interrupteur d'un FX":    {Target: "effect", Param: "on", Effect: "fx1", Value: 1},
		"gain d'un effet":         {Target: "effect", Param: "gain", Effect: "reverb", Value: 1},
		"niveau non défini":       {Target: "strip", Param: "send", Effect: "reverb", Value: math.NaN()},
	}
	for name, command := range cases {
		t.Run(name, func(t *testing.T) {
			if script, err := command.script(layout); err == nil {
				t.Fatalf("commande acceptée à tort : %q", script)
			}
		})
	}
}

func TestReadStateDescribesEveryChannel(t *testing.T) {
	state, err := readState(newDemoRemote(), layouts[KindPotato])
	if err != nil {
		t.Fatal(err)
	}
	if len(state.Strips) != 8 || len(state.Buses) != 8 {
		t.Fatalf("%d strips et %d bus ; attendu 8 et 8", len(state.Strips), len(state.Buses))
	}
	first, muted := state.Strips[0], state.Strips[4]
	if first.Name != "IN 1" || first.Label != "Micro" || first.Gain != 0 || first.Mute {
		t.Errorf("premier strip inattendu : %+v", first)
	}
	if !muted.Mute || muted.Gain != -12 {
		t.Errorf("strip 5 inattendu : %+v", muted)
	}
	if state.Strips[5].Gain != -18.5 || state.Buses[7].Name != "B3" {
		t.Errorf("gain ou nom inattendu : %+v, %+v", state.Strips[5], state.Buses[7])
	}
	if first.Group != GroupPhysicalStrip || state.Strips[5].Group != GroupVirtualStrip ||
		state.Buses[4].Group != GroupPhysicalBus || state.Buses[5].Group != GroupVirtualBus {
		t.Errorf("groupes inattendus : %q %q %q %q", first.Group, state.Strips[5].Group, state.Buses[4].Group, state.Buses[5].Group)
	}
	// Strip 1 : envoyé vers A1 et B1 uniquement, dans l'ordre des bus annoncé par l'état.
	wantRoutes := []bool{true, false, false, false, false, true, false, false}
	if len(state.Routes) != 8 || state.Routes[5] != "B1" || !slices.Equal(first.Routes, wantRoutes) || first.Solo {
		t.Errorf("routage inattendu : %v %v", state.Routes, first.Routes)
	}
	if state.Buses[0].Routes != nil {
		t.Errorf("un bus n'a pas de routage : %v", state.Buses[0].Routes)
	}
}

func TestEffectsExistOnlyInPotato(t *testing.T) {
	for _, kind := range []Kind{KindStandard, KindBanana} {
		command := Command{Target: "strip", Param: "send", Effect: "reverb", Value: 5}
		if script, err := command.script(layouts[kind]); err == nil {
			t.Errorf("%s : envoi accepté à tort : %q", layouts[kind].Name, script)
		}
	}
}

func TestReadStateDescribesEffects(t *testing.T) {
	state, err := readState(newDemoRemote(), layouts[KindPotato])
	if err != nil {
		t.Fatal(err)
	}
	want := []Effect{{Key: "reverb", On: true, Switchable: true}, {Key: "delay", Switchable: true}, {Key: "fx1"}, {Key: "fx2"}}
	if !slices.Equal(state.Effects, want) {
		t.Errorf("effets inattendus : %+v", state.Effects)
	}
	// Guitare : 6 vers la réverbération, 3 vers le délai, dans l'ordre des effets.
	if !slices.Equal(state.Strips[1].Sends, []float64{6, 3, 0, 0}) {
		t.Errorf("envois de la guitare : %v", state.Strips[1].Sends)
	}
	if state.Strips[5].Sends != nil {
		t.Errorf("une entrée virtuelle n'a pas d'envoi : %v", state.Strips[5].Sends)
	}
	if !slices.Equal(state.Buses[5].Returns, []float64{3.5, 0, 0, 0}) || state.Buses[0].Sends != nil {
		t.Errorf("retours du stream : %v ; envois d'une sortie : %v", state.Buses[5].Returns, state.Buses[0].Sends)
	}
}

func TestReadStateWithoutEffects(t *testing.T) {
	state, err := readState(newDemoRemoteOf(KindBanana), layouts[KindBanana])
	if err != nil {
		t.Fatal(err)
	}
	if state.Effects == nil || len(state.Effects) != 0 || state.Strips[0].Sends != nil || state.Buses[0].Returns != nil {
		t.Errorf("Banana n'a pas d'effet : %v %v %v", state.Effects, state.Strips[0].Sends, state.Buses[0].Returns)
	}
}

// Un Voicemeeter qui ne connaît pas un paramètre d'effet garde le reste de la console.
func TestUnreadableEffectsAreLeftAside(t *testing.T) {
	remote := newDemoRemote()
	delete(remote.values, "Bus[0].ReturnFx1")
	delete(remote.values, "Fx.Delay.On")
	layout, dropped := layouts[KindPotato].readable(remote)
	if !slices.Equal(dropped, []string{"delay", "fx1"}) {
		t.Fatalf("effets écartés : %v", dropped)
	}
	state, err := readState(remote, layout)
	if err != nil {
		t.Fatal(err)
	}
	if len(state.Effects) != 2 || state.Effects[1].Key != "fx2" || len(state.Strips[0].Sends) != 2 {
		t.Errorf("effets restants : %+v ; envois : %v", state.Effects, state.Strips[0].Sends)
	}
	if len(layouts[KindPotato].Effects) != 4 {
		t.Errorf("la description de Potato ne doit pas être modifiée : %v", layouts[KindPotato].Effects)
	}
}

func TestSceneKeepsEffectLevels(t *testing.T) {
	layout := layouts[KindPotato]
	state, err := readState(newDemoRemote(), layout)
	if err != nil {
		t.Fatal(err)
	}
	script := sceneFromState("Concert", state).script(layout)
	for _, instruction := range []string{"Strip[1].Reverb=6.0;", "Strip[1].Delay=3.0;", "Strip[4].Fx2=0.0;", "Bus[5].ReturnReverb=3.5;", "Bus[7].ReturnFx2=0.0;"} {
		if !strings.Contains(script, instruction) {
			t.Errorf("la scène oublie %q", instruction)
		}
	}
	if strings.Contains(script, "Strip[5].Reverb") || strings.Contains(script, "Fx.Reverb.On") {
		t.Errorf("la scène règle ce qu'elle ne doit pas : %s", script)
	}
	// Une scène d'avant les effets, ou rappelée sur une édition sans effet, n'y touche pas.
	old := Scene{Name: "Avant", Strips: []SceneChannel{{Gain: -3}}, Buses: []SceneChannel{{Gain: 0}}}
	if script := old.script(layout); strings.Contains(script, "Reverb") {
		t.Errorf("une ancienne scène ne règle pas les effets : %s", script)
	}
	if script := sceneFromState("Concert", state).script(layouts[KindBanana]); strings.Contains(script, "Reverb") {
		t.Errorf("Banana n'a pas d'effet à régler : %s", script)
	}
}

func TestReadLevelsGivesOneValuePerChannel(t *testing.T) {
	levels, err := readLevels(newDemoRemote(), layouts[KindPotato])
	if err != nil {
		t.Fatal(err)
	}
	if len(levels.Strips) != 8 || len(levels.Buses) != 8 {
		t.Fatalf("%d niveaux de strips et %d de bus ; attendu 8 et 8", len(levels.Strips), len(levels.Buses))
	}
	if levels.Strips[4] <= -600 {
		t.Errorf("le niveau d'une entrée coupée doit rester mesuré, obtenu %d", levels.Strips[4])
	}
	if levels.Strips[0] <= -600 || levels.Strips[0] > 0 {
		t.Errorf("niveau du strip 1 hors plage : %d", levels.Strips[0])
	}
}

// recordingRemote note les voies de niveau demandées, pour vérifier le découpage par strip.
type recordingRemote struct {
	*demoRemote
	requested map[LevelType][]int
}

func (r *recordingRemote) Level(levelType LevelType, channel int) (float32, error) {
	r.requested[levelType] = append(r.requested[levelType], channel)
	return 0, nil
}

func TestReadLevelsCoversTheDocumentedChannels(t *testing.T) {
	expected := map[Kind][2]int{KindStandard: {12, 16}, KindBanana: {22, 40}, KindPotato: {34, 64}}
	for kind, counts := range expected {
		remote := &recordingRemote{newDemoRemote(), map[LevelType][]int{}}
		if _, err := readLevels(remote, layouts[kind]); err != nil {
			t.Fatal(err)
		}
		for levelType, want := range map[LevelType]int{LevelPostFaderInput: counts[0], LevelOutput: counts[1]} {
			got := remote.requested[levelType]
			if len(got) != want {
				t.Errorf("%s : %d voies lues pour le type %d ; attendu %d", layouts[kind].Name, len(got), levelType, want)
				continue
			}
			for index, channel := range got {
				if channel != index {
					t.Errorf("%s : voie %d lue en position %d", layouts[kind].Name, channel, index)
					break
				}
			}
		}
	}
}
