package main

import (
	"maps"
	"net/http"
	"slices"
	"testing"
)

func macroByLabel(t *testing.T, state State, label string) MacroState {
	t.Helper()
	position := slices.IndexFunc(state.Macros, func(macro MacroState) bool { return macro.Label == label })
	if position < 0 {
		t.Fatalf("bouton absent : %q", label)
	}
	return state.Macros[position]
}

func TestPadPagesHoldTheirOwnButtonsAndLayout(t *testing.T) {
	server, stream := startHubServer(t, ConfigStore{}, nil)
	page := func(body string) int { return post(t, server, "/api/macros/pages", body) }
	for _, body := range []string{`{"index":1,"label":"Un","mode":"pulse"}`, `{"index":2,"label":"Deux","mode":"pulse"}`} {
		post(t, server, "/api/macros/save", body)
	}
	state := waitForState(t, stream, func(state State) bool { return len(state.Macros) == 2 })
	if state.MacroPages == nil || len(state.MacroPages) != 0 {
		t.Errorf("sans page déclarée, la liste est vide : %v", state.MacroPages)
	}

	// La première page ajoutée donne aussi un nom à la grille d'origine.
	if status := page(`{"action":"add","name":" Musique "}`); status != http.StatusNoContent {
		t.Fatalf("ajout d'une page : statut %d", status)
	}
	page(`{"action":"add","name":"Guitare"}`)
	state = waitForState(t, stream, func(state State) bool { return len(state.MacroPages) == 3 })
	if !slices.Equal(state.MacroPages, []string{defaultFirstPage, "Musique", "Guitare"}) {
		t.Errorf("pages : %v", state.MacroPages)
	}

	// Un bouton range sa page ; la première se note par un champ vide.
	post(t, server, "/api/macros/save", `{"index":3,"label":"Trois","mode":"pulse","page":"musique"}`)
	post(t, server, "/api/macros/save", `{"index":4,"label":"Quatre","mode":"pulse","page":"Principale"}`)
	state = waitForState(t, stream, func(state State) bool { return len(state.Macros) == 4 })
	if macroByLabel(t, state, "Trois").Page != "Musique" || macroByLabel(t, state, "Quatre").Page != "" {
		t.Errorf("pages des boutons : %q et %q", macroByLabel(t, state, "Trois").Page, macroByLabel(t, state, "Quatre").Page)
	}

	// Ranger une page ne touche pas aux autres ; un bouton d'une autre page y est refusé.
	post(t, server, "/api/macros/layout", `{"page":"","cells":[{"id":1,"x":0,"y":0,"w":2,"h":2},{"id":2,"x":4,"y":0,"w":2,"h":2}]}`)
	post(t, server, "/api/macros/layout", `{"page":"Musique","cells":[{"id":3,"x":6,"y":2,"w":3,"h":2}]}`)
	state = waitForState(t, stream, func(state State) bool { return macroByLabel(t, state, "Trois").Cell.X == 6 })
	if macroByLabel(t, state, "Un").Cell.W != 2 || macroByLabel(t, state, "Deux").Cell.X != 4 {
		t.Errorf("ranger la page Musique a déplacé la première : %+v", state.Macros)
	}
	if status := post(t, server, "/api/macros/layout", `{"page":"Musique","cells":[{"id":1,"x":0,"y":0,"w":2,"h":2}]}`); status != http.StatusBadRequest {
		t.Errorf("bouton d'une autre page : statut %d ; attendu 400", status)
	}
	// Changer un bouton de page lui fait perdre sa place ; le modifier sans changer de page, non.
	post(t, server, "/api/macros/save", `{"id":2,"index":2,"label":"Deux","mode":"pulse","page":"Guitare"}`)
	post(t, server, "/api/macros/save", `{"id":1,"index":1,"label":"Un bis","mode":"pulse"}`)
	state = waitForState(t, stream, func(state State) bool {
		return macroByLabel(t, state, "Deux").Page == "Guitare" && state.Macros[0].Label == "Un bis"
	})
	if macroByLabel(t, state, "Deux").Cell != (MacroCell{}) || state.Macros[0].Cell.W != 2 {
		t.Errorf("places après changement de page : %+v", state.Macros)
	}

	// Renommer suit les boutons ; supprimer les renvoie sur la première page.
	page(`{"action":"rename","name":"Musique","to":"Écoute"}`)
	state = waitForState(t, stream, func(state State) bool { return slices.Contains(state.MacroPages, "Écoute") })
	if macroByLabel(t, state, "Trois").Page != "Écoute" {
		t.Errorf("le bouton n'a pas suivi sa page renommée : %q", macroByLabel(t, state, "Trois").Page)
	}
	page(`{"action":"delete","name":"Écoute"}`)
	state = waitForState(t, stream, func(state State) bool { return len(state.MacroPages) == 2 })
	if moved := macroByLabel(t, state, "Trois"); moved.Page != "" || moved.Cell != (MacroCell{}) {
		t.Errorf("bouton d'une page supprimée : %+v", moved)
	}
	// Supprimer la première page : la suivante prend sa place, avec ses boutons à leur place.
	page(`{"action":"delete","name":"Principale"}`)
	state = waitForState(t, stream, func(state State) bool { return len(state.MacroPages) == 0 })
	if kept := macroByLabel(t, state, "Deux"); kept.Page != "" {
		t.Errorf("une seule page restante : plus d'onglets, bouton %+v", kept)
	}

	for _, body := range []string{
		`{"action":"add","name":""}`,
		`{"action":"add","name":"Un nom de page bien trop long"}`,
		`{"action":"rename","name":"Inconnue","to":"x"}`,
		`{"action":"delete","name":"Inconnue"}`,
		`{"action":"vider","name":"x"}`,
	} {
		if status := page(body); status != http.StatusBadRequest {
			t.Errorf("%s : statut %d ; attendu 400", body, status)
		}
	}
	if status := post(t, server, "/api/macros/save", `{"index":5,"label":"x","mode":"pulse","page":"Inconnue"}`); status != http.StatusBadRequest {
		t.Errorf("bouton sur une page inconnue : statut %d ; attendu 400", status)
	}
	page(`{"action":"add","name":"A"}`)
	for _, name := range []string{"B", "C", "D", "E", "F", "G"} {
		page(`{"action":"add","name":"` + name + `"}`)
	}
	if status := page(`{"action":"add","name":"H"}`); status != http.StatusBadRequest {
		t.Errorf("neuvième page : statut %d ; attendu 400", status)
	}
	if status := page(`{"action":"add","name":"a"}`); status != http.StatusBadRequest {
		t.Errorf("page en double : statut %d ; attendu 400", status)
	}
}

func TestTitlesLongPressAndHiddenButtons(t *testing.T) {
	server, stream := startHubServer(t, ConfigStore{}, nil)
	for _, body := range []string{
		`{"label":"Voix","kind":"label","index":9,"mode":"hold","confirm":true,"hidden":true,"longPress":2}`,
		`{"label":"Silence","kind":"mute","channels":[{"target":"strip","index":0}],"hidden":true}`,
		`{"label":"Micro","index":3,"mode":"pulse","longPress":2}`,
		`{"label":"Tenu","index":4,"mode":"hold","longPress":2}`,
	} {
		if status := post(t, server, "/api/macros/save", body); status != http.StatusNoContent {
			t.Fatalf("déclaration %s : statut %d", body, status)
		}
	}
	state := waitForState(t, stream, func(state State) bool { return len(state.Macros) == 4 })
	// Un titre n'agit pas : ni mode maintenu, ni confirmation, ni appui long, et il reste visible.
	if title := state.Macros[0]; title.Kind != macroKindLabel || title.Mode != macroPulse || title.Confirm || title.Hidden || title.LongPress != 0 || title.Index != 0 {
		t.Errorf("titre inattendu : %+v", title)
	}
	if !state.Macros[1].Hidden || state.Macros[2].LongPress != 2 || state.Macros[3].LongPress != 0 {
		t.Errorf("bouton masqué, appui long, bouton maintenu : %+v", state.Macros[1:])
	}
	if status := post(t, server, "/api/macros/trigger", `{"id":1,"on":true}`); status != http.StatusBadRequest {
		t.Errorf("un titre ne se déclenche pas : statut %d", status)
	}
	// L'appui long déclenche l'autre bouton, par son identifiant : rien de nouveau côté serveur.
	post(t, server, "/api/macros/trigger", `{"id":2,"on":true}`)
	waitForState(t, stream, func(state State) bool { return state.Strips[0].Mute && state.Macros[1].On })

	for _, body := range []string{
		`{"id":3,"label":"Micro","index":3,"mode":"pulse","longPress":3}`,
		`{"id":3,"label":"Micro","index":3,"mode":"pulse","longPress":99}`,
		`{"id":3,"label":"Micro","index":3,"mode":"pulse","longPress":1}`,
		`{"id":3,"label":"Micro","index":3,"mode":"pulse","longPress":4}`,
	} {
		if status := post(t, server, "/api/macros/save", body); status != http.StatusBadRequest {
			t.Errorf("%s : statut %d ; attendu 400", body, status)
		}
	}
	// Le bouton visé disparaît : l'appui long n'a plus rien à déclencher.
	post(t, server, "/api/macros/delete", `{"id":2}`)
	state = waitForState(t, stream, func(state State) bool { return len(state.Macros) == 3 })
	if macroByLabel(t, state, "Micro").LongPress != 0 {
		t.Errorf("appui long vers un bouton supprimé : %+v", macroByLabel(t, state, "Micro"))
	}
}

func TestAPageHasAPaletteThatFollowsItsNameAndLeavesWithIt(t *testing.T) {
	server, stream := startHubServer(t, ConfigStore{}, nil)
	page := func(body string) int { return post(t, server, "/api/macros/pages", body) }
	palettes := func(wanted map[string]string) State {
		t.Helper()
		return waitForState(t, stream, func(state State) bool { return maps.Equal(state.MacroPalettes, wanted) })
	}
	post(t, server, "/api/set", `{"target":"strip","index":0,"param":"mute","value":0}`)
	if state := waitForState(t, stream, func(State) bool { return true }); state.MacroPalettes == nil {
		t.Error("sans palette choisie, l'interface reçoit quand même un objet vide")
	}

	// Sans page déclarée, la grille unique a pour nom une chaîne vide.
	if status := page(`{"action":"palette","name":"","to":"ocean"}`); status != http.StatusNoContent {
		t.Fatalf("palette de la grille unique : statut %d", status)
	}
	palettes(map[string]string{"": "ocean"})
	for body, reason := range map[string]string{
		`{"action":"palette","name":"","to":"fluo"}`:        "palette inconnue",
		`{"action":"palette","name":"Absente","to":"mist"}`: "page inconnue",
		`{"action":"palette","name":"","to":"#ff0000"}`:     "une palette n'est pas une couleur libre",
	} {
		if status := page(body); status != http.StatusBadRequest {
			t.Errorf("%s : statut %d ; attendu 400", reason, status)
		}
	}

	page(`{"action":"add","name":"Musique"}`)
	page(`{"action":"add","name":"Guitare"}`)
	// La première page se désigne par son nom comme par une chaîne vide ; la casse est ignorée.
	page(`{"action":"palette","name":"principale","to":"slate"}`)
	page(`{"action":"palette","name":"musique","to":"ember"}`)
	page(`{"action":"palette","name":"Guitare","to":"mist"}`)
	palettes(map[string]string{"": "slate", "Musique": "ember", "Guitare": "mist"})

	page(`{"action":"rename","name":"Musique","to":"Sons"}`)
	palettes(map[string]string{"": "slate", "Sons": "ember", "Guitare": "mist"})
	page(`{"action":"palette","name":"Guitare","to":""}`)
	palettes(map[string]string{"": "slate", "Sons": "ember"})
	// La première page supprimée, la suivante prend sa place, avec sa palette.
	page(`{"action":"delete","name":"Principale"}`)
	palettes(map[string]string{"": "ember"})
	page(`{"action":"delete","name":"Guitare"}`)
	state := palettes(map[string]string{"": "ember"})
	if len(state.MacroPages) != 0 {
		t.Errorf("une seule page restante : plus d'onglets, %v", state.MacroPages)
	}
}

func TestAButtonHasAStyleAndAShapeFromClosedLists(t *testing.T) {
	server, stream := startHubServer(t, ConfigStore{}, nil)
	save := func(body string) int { return post(t, server, "/api/macros/save", body) }
	if status := save(`{"index":1,"label":"Contour","mode":"toggle","style":"outline","shape":"pill"}`); status != http.StatusNoContent {
		t.Fatalf("bouton en contour et en gélule : statut %d", status)
	}
	save(`{"index":2,"label":"Comme le pavé","mode":"pulse"}`)
	state := waitForState(t, stream, func(state State) bool { return len(state.Macros) == 2 })
	if styled := macroByLabel(t, state, "Contour"); styled.Style != "outline" || styled.Shape != "pill" {
		t.Errorf("style et forme gardés : %q, %q", styled.Style, styled.Shape)
	}
	if plain := macroByLabel(t, state, "Comme le pavé"); plain.Style != "" || plain.Shape != "" {
		t.Errorf("sans choix, le bouton suit le pavé : %q, %q", plain.Style, plain.Shape)
	}
	// Un titre de zone n'a pas l'allure d'un bouton : son style et sa forme sont effacés.
	save(`{"kind":"label","label":"Zone","style":"outline","shape":"pill"}`)
	state = waitForState(t, stream, func(state State) bool { return len(state.Macros) == 3 })
	if title := macroByLabel(t, state, "Zone"); title.Style != "" || title.Shape != "" {
		t.Errorf("titre de zone : style %q, forme %q ; attendu aucun", title.Style, title.Shape)
	}
	for _, body := range []string{
		`{"index":3,"label":"X","mode":"pulse","style":"neon"}`,
		`{"index":3,"label":"X","mode":"pulse","shape":"star"}`,
		`{"index":3,"label":"X","mode":"pulse","style":"Outline"}`,
		`{"index":3,"label":"X","mode":"pulse","shape":"border-radius:0"}`,
	} {
		if status := save(body); status != http.StatusBadRequest {
			t.Errorf("%s : statut %d ; attendu 400", body, status)
		}
	}
}

func TestANewButtonCanBeBornAtAChosenPlace(t *testing.T) {
	server, stream := startHubServer(t, ConfigStore{}, nil)
	save := func(body string) int { return post(t, server, "/api/macros/save", body) }
	if status := save(`{"label":"Charge","kind":"value","value":"system","cell":{"x":4,"y":2,"w":4,"h":2}}`); status != http.StatusNoContent {
		t.Fatalf("case posée à sa place : statut %d", status)
	}
	// Une place déjà prise : le bouton est créé, et rangé automatiquement.
	save(`{"label":"Repos","kind":"rest","cell":{"x":6,"y":3,"w":2,"h":2}}`)
	save(`{"label":"Libre","kind":"rest","cell":{"x":0,"y":0,"w":2,"h":2}}`)
	state := waitForState(t, stream, func(state State) bool { return len(state.Macros) == 3 })
	if cell := state.Macros[0].Cell; cell != (MacroCell{X: 4, Y: 2, W: 4, H: 2}) {
		t.Errorf("case du premier : %+v", cell)
	}
	if cell := state.Macros[1].Cell; cell != (MacroCell{}) {
		t.Errorf("place prise : case %+v ; attendu aucune", cell)
	}
	if cell := state.Macros[2].Cell; cell != (MacroCell{W: 2, H: 2}) {
		t.Errorf("case du troisième : %+v", cell)
	}
	// Hors de la grille : refusé. Modifier un bouton ne le déplace toujours pas.
	for _, body := range []string{
		`{"label":"x","kind":"rest","cell":{"x":11,"y":0,"w":2,"h":2}}`,
		`{"label":"x","kind":"rest","cell":{"x":0,"y":0,"w":0,"h":2}}`,
		`{"label":"x","kind":"rest","cell":{"x":-1,"y":0,"w":2,"h":2}}`,
	} {
		if status := save(body); status != http.StatusBadRequest {
			t.Errorf("%s : statut %d ; attendu 400", body, status)
		}
	}
	save(`{"id":1,"label":"Charge du PC","kind":"value","value":"system","cell":{"x":0,"y":8,"w":4,"h":2}}`)
	state = waitForState(t, stream, func(state State) bool { return state.Macros[0].Label == "Charge du PC" })
	if cell := state.Macros[0].Cell; cell != (MacroCell{X: 4, Y: 2, W: 4, H: 2}) {
		t.Errorf("case après modification : %+v", cell)
	}
}

func TestAFolderCanBeBornOnTheCellOfAButtonItTakesIn(t *testing.T) {
	server, stream := startHubServer(t, ConfigStore{}, nil)
	save := func(body string) int { return post(t, server, "/api/macros/save", body) }
	save(`{"label":"Un","kind":"rest","cell":{"x":2,"y":2,"w":2,"h":2}}`)
	save(`{"label":"Deux","kind":"rest","cell":{"x":6,"y":2,"w":2,"h":2}}`)
	save(`{"label":"Trois","kind":"rest","cell":{"x":0,"y":6,"w":2,"h":2}}`)
	// Le dossier range « Un » et « Deux », et prend la case de « Un ».
	if status := save(`{"label":"Dossier","kind":"folder","items":[1,2],"cell":{"x":2,"y":2,"w":2,"h":2}}`); status != http.StatusNoContent {
		t.Fatalf("dossier né sur la case d'un de ses boutons : statut %d", status)
	}
	state := waitForState(t, stream, func(state State) bool { return len(state.Macros) == 4 })
	if cell := state.Macros[3].Cell; cell != (MacroCell{X: 2, Y: 2, W: 2, H: 2}) {
		t.Errorf("case du dossier : %+v", cell)
	}
	// La case d'un bouton resté sur le pavé n'est pas à prendre ; celle d'un bouton rangé, si.
	save(`{"label":"Sur Trois","kind":"rest","cell":{"x":0,"y":6,"w":2,"h":2}}`)
	save(`{"label":"Sur Deux","kind":"rest","cell":{"x":6,"y":2,"w":2,"h":2}}`)
	state = waitForState(t, stream, func(state State) bool { return len(state.Macros) == 6 })
	if cell := state.Macros[4].Cell; cell != (MacroCell{}) {
		t.Errorf("case d'un bouton du pavé prise par un autre : %+v", cell)
	}
	if cell := state.Macros[5].Cell; cell != (MacroCell{X: 6, Y: 2, W: 2, H: 2}) {
		t.Errorf("case laissée par un bouton rangé : %+v", cell)
	}
}
