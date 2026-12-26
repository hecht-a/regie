package main

import (
	"context"
	"fmt"
	"net/http"
	"path/filepath"
	"slices"
	"testing"
	"time"
)

func TestAFolderHoldsOtherButtonsAndForgetsTheDeletedOnes(t *testing.T) {
	server, stream := startHubServer(t, ConfigStore{}, nil)
	save := func(body string) int { return post(t, server, "/api/macros/save", body) }
	for _, body := range []string{
		`{"index":1,"label":"Un","mode":"pulse"}`,
		`{"index":2,"label":"Deux","mode":"toggle"}`,
		`{"kind":"label","label":"Zone"}`,
	} {
		save(body)
	}
	waitForState(t, stream, func(state State) bool { return len(state.Macros) == 3 })

	if status := save(`{"kind":"folder","label":"Jeu","items":[2,1],"confirm":true,"longPress":1,"style":"outline"}`); status != http.StatusNoContent {
		t.Fatalf("dossier de deux boutons : statut %d", status)
	}
	state := waitForState(t, stream, func(state State) bool { return len(state.Macros) == 4 })
	folder := macroByLabel(t, state, "Jeu")
	if !slices.Equal(folder.Items, []int{2, 1}) || folder.Mode != macroPulse || folder.Confirm || folder.LongPress != 0 || folder.Style != "outline" {
		t.Errorf("dossier enregistré : %+v", folder.Macro)
	}
	for body, reason := range map[string]string{
		`{"kind":"folder","label":"Vide","items":[]}`:                                            "dossier vide",
		`{"kind":"folder","label":"Doublon","items":[1,1]}`:                                      "bouton cité deux fois",
		`{"kind":"folder","label":"Inconnu","items":[99]}`:                                       "bouton inconnu",
		`{"kind":"folder","label":"Titre","items":[3]}`:                                          "titre de zone dans un dossier",
		`{"kind":"folder","label":"Gigogne","items":[4]}`:                                        "dossier dans un dossier",
		`{"id":4,"kind":"folder","label":"Jeu","items":[4]}`:                                     "dossier qui se contient",
		`{"id":1,"kind":"folder","label":"Un","items":[2]}`:                                      "bouton rangé qui devient dossier",
		`{"id":2,"kind":"label","label":"Deux"}`:                                                 "bouton rangé qui devient titre",
		`{"index":5,"label":"Long","mode":"pulse","longPress":4}`:                                "appui long sur un dossier",
		`{"kind":"folder","label":"Trop","items":[1,2,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19]}`: "trop de boutons",
	} {
		if status := save(body); status != http.StatusBadRequest {
			t.Errorf("%s : statut %d ; attendu 400", reason, status)
		}
	}
	if status := post(t, server, "/api/macros/trigger", `{"id":4,"on":true}`); status != http.StatusBadRequest {
		t.Errorf("appui sur un dossier : statut %d ; attendu 400 (il se déplie sur la tablette)", status)
	}
	// Seuls les dossiers gardent une liste de boutons.
	save(`{"id":1,"index":1,"label":"Un","mode":"pulse","items":[2]}`)
	post(t, server, "/api/macros/delete", `{"id":2}`)
	state = waitForState(t, stream, func(state State) bool { return len(state.Macros) == 3 })
	if folder := macroByLabel(t, state, "Jeu"); !slices.Equal(folder.Items, []int{1}) {
		t.Errorf("après suppression d'un de ses boutons, le dossier contient %v ; attendu [1]", folder.Items)
	}
	if plain := macroByLabel(t, state, "Un"); plain.Items != nil {
		t.Errorf("un bouton ordinaire n'a pas de liste : %v", plain.Items)
	}
}

func TestAButtonCanShowOnlyWhileASceneIsActive(t *testing.T) {
	server, stream := startHubServer(t, ConfigStore{}, nil)
	save := func(body string) int { return post(t, server, "/api/macros/save", body) }
	dormant := func(label string, wanted bool) State {
		t.Helper()
		return waitForState(t, stream, func(state State) bool {
			position := slices.IndexFunc(state.Macros, func(macro MacroState) bool { return macro.Label == label })
			return position >= 0 && state.Macros[position].Dormant == wanted
		})
	}
	for body, reason := range map[string]string{
		`{"index":1,"label":"X","mode":"pulse","showIf":"scene","showScene":"Absente"}`: "scène inconnue",
		`{"index":1,"label":"X","mode":"pulse","showIf":"scene"}`:                       "scène manquante",
		`{"index":1,"label":"X","mode":"pulse","showIf":"moon"}`:                        "condition inconnue",
		`{"index":1,"label":"X","mode":"pulse","showIf":"app"}`:                         "application manquante",
		`{"index":1,"label":"X","mode":"pulse","showIf":"app","showApp":"a\u0000b"}`:    "application invalide",
	} {
		if status := save(body); status != http.StatusBadRequest {
			t.Errorf("%s : statut %d ; attendu 400", reason, status)
		}
	}
	post(t, server, "/api/scenes/save", `{"name":"Jeu"}`)
	post(t, server, "/api/scenes/save", `{"name":"Musique"}`)
	state := waitForState(t, stream, func(state State) bool { return state.ActiveScene == "Musique" })
	if len(state.Scenes) != 2 {
		t.Fatalf("scènes : %v", state.Scenes)
	}
	// La condition efface ce qu'elle n'utilise pas.
	if status := save(`{"index":1,"label":"Manette","mode":"pulse","showIf":"scene","showScene":"Jeu","showApp":"demo:Discord.lnk"}`); status != http.StatusNoContent {
		t.Fatalf("bouton conditionnel : statut %d", status)
	}
	save(`{"index":2,"label":"Toujours","mode":"pulse","showScene":"Jeu"}`)
	// Les deux enregistrements peuvent arriver dans le même état : on attend les deux boutons.
	state = waitForState(t, stream, func(state State) bool { return len(state.Macros) == 2 })
	if button := macroByLabel(t, state, "Manette"); !button.Dormant || button.ShowApp != "" || button.ShowScene != "Jeu" {
		t.Errorf("condition enregistrée : %+v", button)
	}
	if always := macroByLabel(t, state, "Toujours"); always.Dormant || always.ShowScene != "" {
		t.Errorf("sans condition, un bouton est toujours visible : %+v", always)
	}

	post(t, server, "/api/scenes/apply", `{"name":"Jeu"}`)
	if state = dormant("Manette", false); state.ActiveScene != "Jeu" {
		t.Errorf("scène active : %q ; attendu Jeu", state.ActiveScene)
	}
	post(t, server, "/api/scenes/apply", `{"name":"Musique"}`)
	dormant("Manette", true)
	// Un bouton de scène active la sienne, comme la barre du haut.
	save(`{"kind":"scene","scene":"Jeu","label":"Mode jeu"}`)
	waitForState(t, stream, func(state State) bool { return len(state.Macros) == 3 })
	post(t, server, "/api/macros/trigger", `{"id":3,"on":true}`)
	dormant("Manette", false)

	// La scène supprimée, le bouton ne disparaît pas pour de bon : il perd sa condition.
	post(t, server, "/api/scenes/delete", `{"name":"Jeu"}`)
	state = waitForState(t, stream, func(state State) bool { return len(state.Scenes) == 1 })
	if button := macroByLabel(t, state, "Manette"); button.ShowIf != "" || button.Dormant || state.ActiveScene != "" {
		t.Errorf("après suppression de la scène : %+v, scène active %q", button, state.ActiveScene)
	}
}

func TestAButtonCanShowOnlyWhileAnApplicationIsOpen(t *testing.T) {
	launcher := &demoLauncher{}
	var hub *Hub
	server, stream := startHubServer(t, ConfigStore{}, func(started *Hub) { hub, started.launcher = started, launcher })
	ctx, cancel := context.WithCancel(context.Background())
	t.Cleanup(cancel)
	go hub.FollowApps(ctx, 20*time.Millisecond)
	dormant := func(wanted bool) {
		t.Helper()
		waitForState(t, stream, func(state State) bool { return len(state.Macros) == 2 && state.Macros[1].Dormant == wanted })
	}
	post(t, server, "/api/macros/save", `{"kind":"app","app":"demo:Discord.lnk","label":"Ouvrir Discord"}`)
	post(t, server, "/api/macros/save", `{"index":7,"label":"Sourdine Discord","mode":"toggle","showIf":"app","showApp":"demo:Discord.lnk","showScene":"Jeu"}`)
	// Discord fermé : le bouton s'endort dès que le serveur a regardé.
	dormant(true)
	post(t, server, "/api/macros/trigger", `{"id":1,"on":true}`)
	dormant(false)
	// Dans la démonstration, rouvrir une application la referme.
	post(t, server, "/api/macros/trigger", `{"id":1,"on":true}`)
	dormant(true)
}

func TestTheLauncherTellsWhetherAnApplicationIsOpen(t *testing.T) {
	roots := testStartMenu(t)
	open, probed := false, 0
	launcher := &startMenuLauncher{
		roots: roots,
		probe: func(path string) func() bool {
			probed++
			if filepath.Ext(path) == ".url" {
				return nil // le PC ne sait pas reconnaître un raccourci internet
			}
			return func() bool { return open }
		},
	}
	const known, unreadable = "user:Discord.lnk", "user:Jeux/Echecs.url"
	if launcher.Running(known) {
		t.Error("application fermée annoncée ouverte")
	}
	open = true
	if !launcher.Running(known) {
		t.Error("application ouverte annoncée fermée")
	}
	if probed != 1 {
		t.Errorf("le raccourci a été lu %d fois ; attendu une seule", probed)
	}
	// Quand on ne peut pas savoir, la réponse est oui : le bouton reste visible.
	if !launcher.Running(unreadable) || !launcher.Running("user:Absente.lnk") || !(noLauncher{}).Running(known) {
		t.Error("une application qu'on ne sait pas reconnaître doit être tenue pour ouverte")
	}
	if !(&startMenuLauncher{roots: roots}).Running(known) {
		t.Error("sans moyen de regarder, une application est tenue pour ouverte")
	}
}

func TestARestScreenButtonIsKeptButNeverActsOnThePC(t *testing.T) {
	server, stream := startHubServer(t, ConfigStore{}, nil)
	if status := post(t, server, "/api/macros/save", `{"kind":"rest","label":"Repos","style":"outline","mode":"toggle","confirm":true,"hidden":true}`); status != http.StatusNoContent {
		t.Fatalf("bouton d'écran de repos : statut %d", status)
	}
	state := waitForState(t, stream, func(state State) bool { return len(state.Macros) == 1 })
	rest := state.Macros[0]
	// Il garde l'allure d'un bouton, mais rien de ce qui suppose une action sur le PC.
	if rest.Kind != macroKindRest || rest.Style != "outline" || rest.Mode != macroPulse || rest.Confirm || rest.Hidden || rest.On {
		t.Errorf("bouton d'écran de repos enregistré : %+v", rest)
	}
	if status := post(t, server, "/api/macros/trigger", fmt.Sprintf(`{"id":%d,"on":true}`, rest.ID)); status != http.StatusBadRequest {
		t.Errorf("appui sur l'écran de repos côté PC : statut %d ; attendu 400 (il s'affiche sur la tablette)", status)
	}
}
