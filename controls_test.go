package main

import (
	"slices"
	"strings"
	"testing"
)

func TestControlScript(t *testing.T) {
	layout := layouts[KindPotato]
	cases := []struct {
		name    string
		command Command
		want    string
	}{
		{"compresseur d'une entrée matérielle", Command{Target: "strip", Index: 0, Param: "control", Control: "comp", Value: 4.56}, "Strip[0].Comp=4.6;"},
		{"porte bornée en haut", Command{Target: "strip", Index: 4, Param: "control", Control: "gate", Value: 40}, "Strip[4].Gate=10.0;"},
		{"égaliseur allumé", Command{Target: "strip", Index: 1, Param: "control", Control: "eq", Value: 1}, "Strip[1].EQ.on=1;"},
		{"interrupteur : toute valeur est ramenée à 0 ou 1", Command{Target: "strip", Index: 1, Param: "control", Control: "pitch", Value: 7}, "Strip[1].Pitch.On=1;"},
		{"hauteur de la voix", Command{Target: "strip", Index: 0, Param: "control", Control: "pitchShift", Value: -3.5}, "Strip[0].Pitch.PitchValue=-3.5;"},
		{"égaliseur d'une entrée virtuelle", Command{Target: "strip", Index: 5, Param: "control", Control: "eqLow", Value: -20}, "Strip[5].EQGain1=-12.0;"},
		{"karaoké, en nombre entier", Command{Target: "strip", Index: 6, Param: "control", Control: "karaoke", Value: 2.4}, "Strip[6].Karaoke=2;"},
		{"limiteur d'une entrée", Command{Target: "strip", Index: 7, Param: "control", Control: "limit", Value: -3}, "Strip[7].Limit=-3.0;"},
		{"limiteur d'une sortie, arrêté à 0 dB", Command{Target: "bus", Index: 5, Param: "control", Control: "limit", Value: 6}, "Bus[5].Limit=0.0;"},
		{"sortie en stéréo inversée", Command{Target: "bus", Index: 0, Param: "control", Control: "mono", Value: 2}, "Bus[0].Mono=2;"},
		{"mode d'une sortie", Command{Target: "bus", Index: 2, Param: "control", Control: "mode", Value: 3}, "Bus[2].mode.Repeat=1;"},
		{"mode borné au dernier choix", Command{Target: "bus", Index: 2, Param: "control", Control: "mode", Value: 99}, "Bus[2].mode.RightOnly=1;"},
		{"retard d'une sortie matérielle", Command{Target: "bus", Index: 1, Param: "control", Control: "delay", Value: 120.4}, "Option.delay[1]=120;"},
		{"niveau d'un lien", Command{Target: "strip", Index: 5, Param: "routeGain", Route: "B1", Value: -9.04}, "Strip[5].GainLayer[5]=-9.0;"},
		{"niveau d'un lien borné", Command{Target: "strip", Index: 0, Param: "routeGain", Route: "A1", Value: 40}, "Strip[0].GainLayer[0]=12.0;"},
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

func TestControlScriptRejectsWhatAChannelDoesNotHave(t *testing.T) {
	potato, banana := layouts[KindPotato], layouts[KindBanana]
	cases := map[string]struct {
		layout  Layout
		command Command
	}{
		"réglage inconnu":                         {potato, Command{Target: "strip", Index: 0, Param: "control", Control: "Gain"}},
		"nom de paramètre à la place d'une clé":   {potato, Command{Target: "strip", Index: 0, Param: "control", Control: "Strip[0].Comp"}},
		"compresseur sur une entrée virtuelle":    {potato, Command{Target: "strip", Index: 5, Param: "control", Control: "comp"}},
		"égaliseur 3 bandes sur une matérielle":   {potato, Command{Target: "strip", Index: 0, Param: "control", Control: "eqLow"}},
		"retard sur une sortie virtuelle":         {potato, Command{Target: "bus", Index: 5, Param: "control", Control: "delay"}},
		"réglage d'entrée demandé sur une sortie": {potato, Command{Target: "bus", Index: 0, Param: "control", Control: "comp"}},
		"voie hors limites":                       {potato, Command{Target: "strip", Index: 8, Param: "control", Control: "mono"}},
		"voie négative":                           {potato, Command{Target: "bus", Index: -1, Param: "control", Control: "eq"}},
		"cible inconnue":                          {potato, Command{Target: "effect", Index: 0, Param: "control", Control: "eq"}},
		"débruiteur dans Banana":                  {banana, Command{Target: "strip", Index: 0, Param: "control", Control: "denoiser"}},
		"niveau de lien dans Banana":              {banana, Command{Target: "strip", Index: 0, Param: "routeGain", Route: "A1"}},
		"niveau de lien vers un bus inconnu":      {potato, Command{Target: "strip", Index: 0, Param: "routeGain", Route: "C1"}},
		"niveau de lien d'une sortie":             {potato, Command{Target: "bus", Index: 0, Param: "routeGain", Route: "A1"}},
		"niveau de lien d'une entrée inexistante": {potato, Command{Target: "strip", Index: 9, Param: "routeGain", Route: "A1"}},
	}
	for name, test := range cases {
		t.Run(name, func(t *testing.T) {
			if script, err := test.command.script(test.layout); err == nil {
				t.Fatalf("commande acceptée : %q", script)
			}
		})
	}
}

func TestControlsFollowTheEdition(t *testing.T) {
	keys := func(specs []ControlSpec) []string {
		var keys []string
		for _, spec := range specs {
			keys = append(keys, spec.Key)
		}
		return keys
	}
	standard, banana, potato := layouts[KindStandard], layouts[KindBanana], layouts[KindPotato]
	if got := keys(standard.StripControls); !slices.Equal(got, []string{"eqLow", "eqMid", "eqHigh", "mono", "panX", "panY", "colorX", "colorY"}) {
		t.Errorf("réglages d'entrée de Voicemeeter : %v", got)
	}
	if got := keys(standard.BusControls); !slices.Equal(got, []string{"mono", "delay"}) {
		t.Errorf("réglages de sortie de Voicemeeter : %v", got)
	}
	if got := keys(banana.StripControls); !slices.Contains(got, "comp") || slices.Contains(got, "denoiser") || slices.Contains(got, "pitch") {
		t.Errorf("réglages d'entrée de Banana : %v", got)
	}
	if !slices.Contains(keys(potato.StripControls), "denoiser") || !potato.RouteGains || banana.RouteGains {
		t.Errorf("Potato seul a le débruiteur et le niveau par lien")
	}
	mode, _ := findControl(potato.BusControls, "mode")
	if mode.Max != float64(len(mode.Choices)-1) || len(mode.Choices) != 14 {
		t.Errorf("le mode d'une sortie va de 0 à son dernier choix : max %v pour %d choix", mode.Max, len(mode.Choices))
	}
}

func TestReadStateDescribesControls(t *testing.T) {
	state, err := readState(newDemoRemote(), layouts[KindPotato])
	if err != nil {
		t.Fatal(err)
	}
	micro, music, headphones, stream := state.Strips[0], state.Strips[5], state.Buses[0], state.Buses[5]
	if micro.Controls["comp"] != 4.5 || micro.Controls["gate"] != 3 || micro.Controls["limit"] != 12 {
		t.Errorf("traitements du micro : %v", micro.Controls)
	}
	if _, has := micro.Controls["eqLow"]; has {
		t.Errorf("une entrée matérielle n'a pas l'égaliseur 3 bandes : %v", micro.Controls)
	}
	if _, has := music.Controls["comp"]; has || music.Controls["eqLow"] != 3 || music.Controls["limit"] != -3 {
		t.Errorf("traitements de la musique : %v", music.Controls)
	}
	if headphones.Controls["eq"] != 1 || headphones.Controls["mode"] != 0 || headphones.Controls["delay"] != 0 {
		t.Errorf("traitements du casque : %v", headphones.Controls)
	}
	if _, has := stream.Controls["delay"]; has || stream.Controls["limit"] != -1 {
		t.Errorf("traitements du stream : %v", stream.Controls)
	}
	if len(micro.RouteGains) != 8 || micro.RouteGains[0] != -6 || music.RouteGains[0] != -12 || state.Buses[0].RouteGains != nil {
		t.Errorf("niveaux des liens : %v %v", micro.RouteGains, music.RouteGains)
	}
	info := slices.IndexFunc(state.Controls, func(info ControlInfo) bool { return info.Target == "bus" && info.Key == "limit" })
	if info < 0 || state.Controls[info].Min != -20 || state.Controls[info].Max != 0 || state.Controls[info].Step != 0.1 {
		t.Errorf("description du limiteur de sortie : %+v", state.Controls)
	}
}

func TestBusModeIsReadFromItsActiveChoice(t *testing.T) {
	remote := newDemoRemote()
	layout := layouts[KindPotato]
	script, err := Command{Target: "bus", Index: 1, Param: "control", Control: "mode", Value: 5}.script(layout)
	if err != nil {
		t.Fatal(err)
	}
	if err := remote.Run(script); err != nil {
		t.Fatal(err)
	}
	state, err := readState(remote, layout)
	if err != nil {
		t.Fatal(err)
	}
	if state.Buses[1].Controls["mode"] != 5 || state.Buses[0].Controls["mode"] != 0 {
		t.Errorf("modes lus : %v et %v", state.Buses[1].Controls["mode"], state.Buses[0].Controls["mode"])
	}
}

// Un Voicemeeter qui ne connaît pas un traitement garde le reste de la console.
func TestUnreadableControlsAreLeftAside(t *testing.T) {
	remote := newDemoRemote()
	delete(remote.values, "Strip[0].Denoiser")
	delete(remote.values, "Bus[0].mode.TVMix")
	delete(remote.values, "Bus[0].Limit")
	delete(remote.values, "Strip[0].GainLayer[0]")
	layout, dropped := layouts[KindPotato].readable(remote)
	if !slices.Equal(dropped, []string{"strip.denoiser", "bus.limit", "bus.mode", "routeGain"}) {
		t.Fatalf("réglages écartés : %v", dropped)
	}
	state, err := readState(remote, layout)
	if err != nil {
		t.Fatal(err)
	}
	if _, has := state.Strips[0].Controls["denoiser"]; has || state.Strips[0].Controls["comp"] != 4.5 || state.Strips[0].RouteGains != nil {
		t.Errorf("traitements restants : %v, niveaux de lien : %v", state.Strips[0].Controls, state.Strips[0].RouteGains)
	}
	if _, err := (Command{Target: "strip", Index: 0, Param: "control", Control: "denoiser", Value: 2}).script(layout); err == nil {
		t.Error("un réglage écarté ne doit plus être accepté")
	}
	if !layouts[KindPotato].RouteGains {
		t.Error("la description de Potato ne doit pas être modifiée")
	}
}

func TestSceneKeepsControlsAndRouteGains(t *testing.T) {
	layout := layouts[KindPotato]
	state, err := readState(newDemoRemote(), layout)
	if err != nil {
		t.Fatal(err)
	}
	script := sceneFromState("Concert", state).script(layout)
	for _, instruction := range []string{
		"Strip[0].Comp=4.5;", "Strip[0].GainLayer[0]=-6.0;", "Strip[5].EQGain1=3.0;", "Strip[5].Limit=-3.0;",
		"Bus[0].EQ.on=1;", "Bus[5].Limit=-1.0;", "Bus[0].mode.normal=1;", "Option.delay[0]=0;",
	} {
		if !strings.Contains(script, instruction) {
			t.Errorf("la scène oublie %q", instruction)
		}
	}
	if strings.Contains(script, "Strip[5].Comp") || strings.Contains(script, "Option.delay[5]") {
		t.Errorf("la scène règle ce qu'une voie n'a pas : %s", script)
	}
	// Une scène d'avant les traitements n'y touche pas ; Banana ignore ce qu'il n'a pas.
	old := Scene{Name: "Avant", Strips: []SceneChannel{{Gain: -3}}, Buses: []SceneChannel{{Gain: 0}}}
	if script := old.script(layout); strings.Contains(script, "Comp") || strings.Contains(script, "GainLayer") || strings.Contains(script, "mode") {
		t.Errorf("une ancienne scène ne règle pas les traitements : %s", script)
	}
	onBanana := sceneFromState("Concert", state).script(layouts[KindBanana])
	if strings.Contains(onBanana, "Denoiser") || strings.Contains(onBanana, "GainLayer") || !strings.Contains(onBanana, "Strip[0].Comp=4.5;") {
		t.Errorf("scène rappelée sur Banana : %s", onBanana)
	}
}
