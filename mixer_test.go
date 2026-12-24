package main

import (
	"math"
	"slices"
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
