package main

import (
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
)

func presetNames(state State, target string) []string {
	var names []string
	for _, preset := range state.Presets {
		if preset.Target == target {
			names = append(names, preset.Name)
		}
	}
	return names
}

func TestIntellipanPadsAreSetToTheHundredth(t *testing.T) {
	server, stream := startHubServer(t, ConfigStore{}, nil)
	set := func(index int, control string, value float64) int {
		return post(t, server, "/api/set", fmt.Sprintf(`{"target":"strip","index":%d,"param":"control","control":%q,"value":%v}`, index, control, value))
	}
	set(0, "colorX", -0.374)
	set(0, "colorY", 0.5)
	set(0, "fxX", 0.9) // hors limites : ramené au bord du pavé
	set(5, "panX", 0.25)
	set(5, "panY", -3)
	state := waitForState(t, stream, func(state State) bool { return state.Strips[5].Controls["panX"] == 0.25 })
	micro, music := state.Strips[0].Controls, state.Strips[5].Controls
	if micro["colorX"] != -0.37 || micro["colorY"] != 0.5 || micro["fxX"] != 0.5 || micro["fxY"] != 0 {
		t.Errorf("pavés du micro inattendus : %v", micro)
	}
	if music["panY"] != 0 {
		t.Errorf("position de la musique inattendue : %v", music)
	}
	// La couleur de voix et la modulation n'existent que sur les entrées matérielles.
	if _, has := music["colorX"]; has {
		t.Error("une entrée virtuelle n'a pas de couleur de voix")
	}
	if status := set(5, "colorX", 0.1); status != http.StatusBadRequest {
		t.Errorf("couleur de voix sur une entrée virtuelle : statut %d ; attendu 400", status)
	}
	info := slices.IndexFunc(state.Controls, func(info ControlInfo) bool { return info.Target == "strip" && info.Key == "colorX" })
	if info < 0 || state.Controls[info].Min != -0.5 || state.Controls[info].Max != 0.5 || state.Controls[info].Step != stepHundredth {
		t.Errorf("la couleur de voix est mal décrite à l'interface : %+v", state.Controls)
	}
	if script := stripControls[len(stripControls)-6].script(2, -0.126); script != "Strip[2].Pan_x=-0.13;" {
		t.Errorf("script d'un pavé : %q", script)
	}
}

func TestBuiltinPresetsOnlyTouchWhatTheChannelHas(t *testing.T) {
	server, stream := startHubServer(t, ConfigStore{}, nil)
	apply := func(target string, index int, name string) int {
		return post(t, server, "/api/presets/apply", fmt.Sprintf(`{"target":%q,"index":%d,"name":%q}`, target, index, name))
	}
	state := waitForStateAfterPing(t, server, stream)
	if want := []string{"Voix chaude", "Anti-bruit", "Voix radio", "Basses renforcées", "Voix en avant", presetNeutral}; !slices.Equal(presetNames(state, "strip"), want) {
		t.Errorf("effets fournis pour une entrée : %v ; attendu %v", presetNames(state, "strip"), want)
	}
	if !slices.Equal(presetNames(state, "bus"), []string{presetNeutral}) {
		t.Errorf("effets fournis pour une sortie : %v", presetNames(state, "bus"))
	}
	if first := state.Presets[1]; !first.BuiltIn || !slices.Equal(first.Keys, []string{"gate", "denoiser"}) {
		t.Errorf("« Anti-bruit » mal décrit : %+v", first)
	}

	// Sur le micro : la porte et le débruiteur changent, le compresseur reste comme il était.
	if status := apply("strip", 0, "Anti-bruit"); status != http.StatusNoContent {
		t.Fatalf("application : statut %d", status)
	}
	state = waitForState(t, stream, func(state State) bool { return state.Strips[0].Controls["gate"] == 4 })
	if micro := state.Strips[0].Controls; micro["denoiser"] != 5 || micro["comp"] != 4.5 {
		t.Errorf("micro après « Anti-bruit » : %v", micro)
	}
	apply("strip", 0, "Voix chaude")
	state = waitForState(t, stream, func(state State) bool { return state.Strips[0].Controls["colorX"] == -0.2 })
	if micro := state.Strips[0].Controls; micro["comp"] != 4 || micro["gate"] != 2 || micro["colorY"] != 0.2 || micro["denoiser"] != 5 {
		t.Errorf("micro après « Voix chaude » : %v", micro)
	}
	// Une entrée virtuelle n'a ni porte ni débruiteur : l'effet n'y règle rien.
	if status := apply("strip", 5, "Anti-bruit"); status != http.StatusBadRequest {
		t.Errorf("« Anti-bruit » sur une entrée virtuelle : statut %d ; attendu 400", status)
	}
	apply("strip", 5, "Basses renforcées")
	waitForState(t, stream, func(state State) bool {
		return state.Strips[5].Controls["eqLow"] == 4 && state.Strips[5].Controls["eqHigh"] == -1
	})

	// « Neutre » remet tout au repos ; un limiteur au repos est en haut de sa course.
	apply("strip", 0, presetNeutral)
	state = waitForState(t, stream, func(state State) bool { return state.Strips[0].Controls["comp"] == 0 })
	if micro := state.Strips[0].Controls; micro["gate"] != 0 || micro["denoiser"] != 0 || micro["colorX"] != 0 || micro["limit"] != 12 {
		t.Errorf("micro après « Neutre » : %v", micro)
	}
	apply("bus", 1, presetNeutral)
	waitForState(t, stream, func(state State) bool { return state.Buses[1].Controls["limit"] == 0 })

	for _, body := range []string{
		`{"target":"strip","index":0,"name":"Inconnu"}`,
		`{"target":"strip","index":8,"name":"Anti-bruit"}`,
		`{"target":"bus","index":0,"name":"Anti-bruit"}`,
		`{"target":"macro","index":0,"name":"Neutre"}`,
	} {
		if status := post(t, server, "/api/presets/apply", body); status != http.StatusBadRequest {
			t.Errorf("%s : statut %d ; attendu 400", body, status)
		}
	}
}

func TestAChannelsSettingsAreSavedAsAPresetAndGivenToAnother(t *testing.T) {
	store := ConfigStore{path: filepath.Join(t.TempDir(), "config.json")}
	server, stream := startHubServer(t, store, nil)
	if status := post(t, server, "/api/presets/save", `{"target":"strip","index":0,"name":"  Ma voix "}`); status != http.StatusNoContent {
		t.Fatalf("enregistrement : statut %d", status)
	}
	state := waitForState(t, stream, func(state State) bool { return slices.Contains(presetNames(state, "strip"), "Ma voix") })
	if saved := state.Presets[len(state.Presets)-1]; saved.BuiltIn || !slices.Contains(saved.Keys, "comp") || !slices.Contains(saved.Keys, "panX") {
		t.Errorf("effet enregistré mal décrit : %+v", saved)
	}
	written, err := os.ReadFile(store.path)
	if err != nil || !strings.Contains(string(written), `"Ma voix"`) {
		t.Errorf("l'effet doit être gardé dans la configuration : %s (%v)", written, err)
	}

	// Donné à la guitare : elle prend les traitements du micro (porte 3, compresseur 4,5).
	post(t, server, "/api/presets/apply", `{"target":"strip","index":1,"name":"Ma voix"}`)
	state = waitForState(t, stream, func(state State) bool { return state.Strips[1].Controls["gate"] == 3 })
	if guitar := state.Strips[1].Controls; guitar["comp"] != 4.5 || guitar["denoiser"] != 2 || guitar["eq"] != 0 {
		t.Errorf("guitare après « Ma voix » : %v", guitar)
	}
	// Donné à une entrée virtuelle : seuls les traitements communs passent (limiteur, mono, position).
	post(t, server, "/api/presets/apply", `{"target":"strip","index":5,"name":"Ma voix"}`)
	state = waitForState(t, stream, func(state State) bool { return state.Strips[5].Controls["limit"] == 12 })
	if music := state.Strips[5].Controls; music["eqLow"] != 3 {
		t.Errorf("l'égaliseur de la musique ne devait pas bouger : %v", music)
	}

	// Le même nom remplace l'effet, sans en ajouter un second.
	post(t, server, "/api/presets/save", `{"target":"strip","index":5,"name":"Ma voix"}`)
	state = waitForState(t, stream, func(state State) bool {
		return slices.Contains(state.Presets[len(state.Presets)-1].Keys, "eqLow")
	})
	if names := presetNames(state, "strip"); len(names) != 7 {
		t.Errorf("effets après remplacement : %v", names)
	}

	for _, body := range []string{
		`{"target":"strip","index":0,"name":""}`,
		`{"target":"strip","index":0,"name":"neutre"}`,
		`{"target":"strip","index":0,"name":"Voix chaude"}`,
		`{"target":"strip","index":9,"name":"x"}`,
		`{"target":"macro","index":0,"name":"x"}`,
	} {
		if status := post(t, server, "/api/presets/save", body); status != http.StatusBadRequest {
			t.Errorf("enregistrement %s : statut %d ; attendu 400", body, status)
		}
	}
	for _, body := range []string{
		`{"target":"strip","name":"Voix chaude"}`,
		`{"target":"bus","name":"Ma voix"}`,
		`{"target":"strip","name":"Inconnu"}`,
	} {
		if status := post(t, server, "/api/presets/delete", body); status != http.StatusBadRequest {
			t.Errorf("suppression %s : statut %d ; attendu 400", body, status)
		}
	}
	if status := post(t, server, "/api/presets/delete", `{"target":"strip","name":"Ma voix"}`); status != http.StatusNoContent {
		t.Errorf("suppression : statut %d", status)
	}
	waitForState(t, stream, func(state State) bool { return !slices.Contains(presetNames(state, "strip"), "Ma voix") })
}

func TestScenesKeepTheIntellipanPads(t *testing.T) {
	server, stream := startHubServer(t, ConfigStore{}, nil)
	post(t, server, "/api/set", `{"target":"strip","index":0,"param":"control","control":"colorX","value":0.33}`)
	waitForState(t, stream, func(state State) bool { return state.Strips[0].Controls["colorX"] == 0.33 })
	post(t, server, "/api/scenes/save", `{"name":"Voix"}`)
	post(t, server, "/api/set", `{"target":"strip","index":0,"param":"control","control":"colorX","value":0}`)
	waitForState(t, stream, func(state State) bool { return state.Strips[0].Controls["colorX"] == 0 && len(state.Scenes) == 1 })
	post(t, server, "/api/scenes/apply", `{"name":"Voix"}`)
	waitForState(t, stream, func(state State) bool { return state.Strips[0].Controls["colorX"] == 0.33 })
}
