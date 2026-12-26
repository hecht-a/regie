package main

import (
	"bufio"
	"context"
	"io/fs"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"
)

// startHubServer lance un serveur sur le simulateur, après avoir laissé le test régler le
// hub (clavier multimédia, par exemple).
func startHubServer(t *testing.T, store ConfigStore, configure func(*Hub)) (*httptest.Server, *bufio.Scanner) {
	t.Helper()
	hub, err := NewHub(newDemoRemote(), store)
	if err != nil {
		t.Fatal(err)
	}
	if configure != nil {
		configure(hub)
	}
	ctx, cancel := context.WithCancel(context.Background())
	go hub.Run(ctx)
	assets, _ := fs.Sub(embedded, "web/dist")
	server := httptest.NewServer((&Server{hub: hub, token: testToken, port: "8787", assets: assets}).Handler())
	t.Cleanup(func() {
		server.Close()
		cancel()
		<-hub.done
	})
	stream := openStream(t, server)
	waitForState(t, stream, func(State) bool { return true })
	return server, stream
}

func TestCoughButtonMutesWhileHeldAndRestoresOnlyWhatItChanged(t *testing.T) {
	server, stream := startHubServer(t, ConfigStore{}, nil)
	// La guitare est déjà coupée : tousser ne doit pas la rétablir en relâchant.
	post(t, server, "/api/set", `{"target":"strip","index":1,"param":"mute","value":1}`)
	waitForState(t, stream, func(state State) bool { return state.Strips[1].Mute })
	for _, body := range []string{
		`{"label":"Toux","kind":"mute","mode":"hold","confirm":true,"channels":[{"target":"strip","index":0},{"target":"strip","index":1}]}`,
		`{"label":"Parler","kind":"mute","mode":"hold","invert":true,"channels":[{"target":"strip","index":1}]}`,
		`{"label":"Silence","kind":"mute","mode":"toggle","invert":true,"channels":[{"target":"strip","index":2}]}`,
	} {
		if status := post(t, server, "/api/macros/save", body); status != http.StatusNoContent {
			t.Fatalf("déclaration %s : statut %d", body, status)
		}
	}
	state := waitForState(t, stream, func(state State) bool { return len(state.Macros) == 3 })
	if cough := state.Macros[0]; cough.Mode != macroHold || cough.Invert || cough.Confirm || cough.On {
		t.Errorf("bouton « tousser » inattendu : %+v", cough)
	}
	if talk := state.Macros[1]; talk.Mode != macroHold || !talk.Invert {
		t.Errorf("bouton « parler » inattendu : %+v", talk)
	}
	if toggle := state.Macros[2]; toggle.Mode != macroToggle || toggle.Invert {
		t.Errorf("une coupure à deux positions n'a pas d'envers : %+v", toggle)
	}

	// Doigt posé, demande renouvelée, doigt levé.
	post(t, server, "/api/macros/trigger", `{"id":1,"on":true}`)
	waitForState(t, stream, func(state State) bool { return state.Macros[0].On && state.Strips[0].Mute && state.Strips[1].Mute })
	post(t, server, "/api/macros/trigger", `{"id":1,"on":true}`)
	post(t, server, "/api/macros/trigger", `{"id":1,"on":false}`)
	waitForState(t, stream, func(state State) bool { return !state.Macros[0].On && !state.Strips[0].Mute && state.Strips[1].Mute })

	// Doigt posé puis plus de nouvelles : le serveur lève la coupure de lui-même.
	pressed := time.Now()
	post(t, server, "/api/macros/trigger", `{"id":1,"on":true}`)
	waitForState(t, stream, func(state State) bool { return state.Strips[0].Mute })
	waitForState(t, stream, func(state State) bool { return !state.Strips[0].Mute && !state.Macros[0].On })
	if held := time.Since(pressed); held < macroHoldTimeout || held > macroHoldTimeout+time.Second {
		t.Errorf("coupure levée après %v ; attendu environ %v", held, macroHoldTimeout)
	}

	// « Parler » : la voie coupée est rétablie le temps de l'appui.
	post(t, server, "/api/macros/trigger", `{"id":2,"on":true}`)
	waitForState(t, stream, func(state State) bool { return state.Macros[1].On && !state.Strips[1].Mute })
	post(t, server, "/api/macros/trigger", `{"id":2,"on":false}`)
	waitForState(t, stream, func(state State) bool { return !state.Macros[1].On && state.Strips[1].Mute })

	// Un bouton supprimé pendant l'appui ne laisse pas la voie coupée.
	post(t, server, "/api/macros/trigger", `{"id":1,"on":true}`)
	waitForState(t, stream, func(state State) bool { return state.Strips[0].Mute })
	post(t, server, "/api/macros/delete", `{"id":1}`)
	waitForState(t, stream, func(state State) bool { return len(state.Macros) == 2 && !state.Strips[0].Mute })
}

func TestLinkButtonOpensAndClosesALink(t *testing.T) {
	server, stream := startHubServer(t, ConfigStore{}, nil)
	if status := post(t, server, "/api/macros/save", `{"label":"Retour micro","kind":"route","mode":"hold","channels":[{"target":"strip","index":0}],"route":"A1"}`); status != http.StatusNoContent {
		t.Fatalf("déclaration : statut %d", status)
	}
	// Dans la démo, le micro part déjà vers A1 : le bouton est allumé.
	state := waitForState(t, stream, func(state State) bool { return len(state.Macros) == 1 })
	if link := state.Macros[0]; link.Mode != macroToggle || link.Route != "A1" || !link.On {
		t.Errorf("bouton de lien inattendu : %+v", link)
	}
	post(t, server, "/api/macros/trigger", `{"id":1,"on":false}`)
	waitForState(t, stream, func(state State) bool { return !state.Macros[0].On && !state.Strips[0].Routes[0] })
	post(t, server, "/api/macros/trigger", `{"id":1,"on":true}`)
	waitForState(t, stream, func(state State) bool { return state.Macros[0].On && state.Strips[0].Routes[0] })
	// Le lien changé à la main : le bouton suit.
	post(t, server, "/api/set", `{"target":"strip","index":0,"param":"route","route":"A1","value":0}`)
	waitForState(t, stream, func(state State) bool { return !state.Macros[0].On })

	for _, body := range []string{
		`{"label":"x","kind":"route","route":"A1"}`,
		`{"label":"x","kind":"route","route":"A1","channels":[{"target":"bus","index":0}]}`,
		`{"label":"x","kind":"route","route":"A1","channels":[{"target":"strip","index":0},{"target":"strip","index":1}]}`,
		`{"label":"x","kind":"route","route":"C1","channels":[{"target":"strip","index":0}]}`,
		`{"label":"x","kind":"route","route":"A1;Strip[0].Mute=1","channels":[{"target":"strip","index":0}]}`,
		`{"label":"x","kind":"route","channels":[{"target":"strip","index":0}]}`,
	} {
		if status := post(t, server, "/api/macros/save", body); status != http.StatusBadRequest {
			t.Errorf("%s : statut %d ; attendu 400", body, status)
		}
	}
}

func TestMediaButtonPressesAKeyFromTheClosedList(t *testing.T) {
	keys := &demoMediaKeys{}
	server, stream := startHubServer(t, ConfigStore{}, func(hub *Hub) { hub.media = keys })
	for _, body := range []string{
		`{"label":"Pause","kind":"media","media":"playPause","mode":"toggle"}`,
		`{"label":"Suivant","kind":"media","media":"next"}`,
	} {
		if status := post(t, server, "/api/macros/save", body); status != http.StatusNoContent {
			t.Fatalf("déclaration %s : statut %d", body, status)
		}
	}
	state := waitForState(t, stream, func(state State) bool { return len(state.Macros) == 2 })
	if pause := state.Macros[0]; pause.Mode != macroPulse || pause.Media != mediaPlayPause || pause.On {
		t.Errorf("bouton multimédia inattendu : %+v", pause)
	}
	for _, id := range []string{"1", "2", "1"} {
		if status := post(t, server, "/api/macros/trigger", `{"id":`+id+`,"on":true}`); status != http.StatusNoContent {
			t.Fatalf("appui sur le bouton %s : statut %d", id, status)
		}
	}
	keys.mu.Lock()
	pressed := slices.Clone(keys.pressed)
	keys.mu.Unlock()
	if want := []string{mediaPlayPause, mediaNext, mediaPlayPause}; !slices.Equal(pressed, want) {
		t.Errorf("touches pressées : %v ; attendu %v", pressed, want)
	}
	// Une touche hors liste n'est pas enregistrée : la tablette ne choisit pas un code de touche.
	for _, body := range []string{
		`{"label":"x","kind":"media"}`,
		`{"label":"x","kind":"media","media":"volumeUp"}`,
		`{"label":"x","kind":"media","media":"179"}`,
	} {
		if status := post(t, server, "/api/macros/save", body); status != http.StatusBadRequest {
			t.Errorf("%s : statut %d ; attendu 400", body, status)
		}
	}
}

func TestMediaButtonSaysSoWhereThereIsNoKeyboardToPress(t *testing.T) {
	server, stream := startHubServer(t, ConfigStore{}, nil)
	post(t, server, "/api/macros/save", `{"label":"Pause","kind":"media","media":"playPause"}`)
	waitForState(t, stream, func(state State) bool { return len(state.Macros) == 1 })
	if status := post(t, server, "/api/macros/trigger", `{"id":1,"on":true}`); status != http.StatusBadRequest {
		t.Errorf("sans clavier multimédia : statut %d ; attendu 400", status)
	}
}

func TestChannelsAreRenamedAndGivenAnIcon(t *testing.T) {
	store := ConfigStore{path: filepath.Join(t.TempDir(), "config.json")}
	server, stream := startHubServer(t, store, nil)
	if status := post(t, server, "/api/name", `{"target":"strip","index":2,"label":"  Console \"rétro\" ; été  ","icon":" 🎮 "}`); status != http.StatusNoContent {
		t.Fatalf("renommage : statut %d", status)
	}
	post(t, server, "/api/name", `{"target":"bus","index":1,"label":"Salon","icon":""}`)
	state := waitForState(t, stream, func(state State) bool { return state.Buses[1].Label == "Salon" })
	// Le nom passe tel quel, guillemets et point-virgule compris : il n'est jamais mis dans un script.
	if strip := state.Strips[2]; strip.Label != `Console "rétro" ; été` || strip.Icon != "🎮" {
		t.Errorf("entrée renommée : %q, icône %q", strip.Label, strip.Icon)
	}
	if state.Buses[1].Icon != "" || state.Strips[0].Label != "Micro" {
		t.Errorf("voies touchées à tort : icône %q, nom %q", state.Buses[1].Icon, state.Strips[0].Label)
	}
	saved, err := os.ReadFile(store.path)
	if err != nil || !strings.Contains(string(saved), `"stripIcons"`) || strings.Contains(string(saved), "Salon") {
		t.Errorf("l'icône est gardée par Régie, le nom par Voicemeeter : %s (%v)", saved, err)
	}

	// Nom vide : la voie reprend son nom d'origine ; icône vide : elle la perd.
	post(t, server, "/api/name", `{"target":"strip","index":2,"label":"","icon":""}`)
	waitForState(t, stream, func(state State) bool { return state.Strips[2].Label == "" && state.Strips[2].Icon == "" })

	for _, body := range []string{
		`{"target":"strip","index":8,"label":"x"}`,
		`{"target":"strip","index":-1,"label":"x"}`,
		`{"target":"macro","index":0,"label":"x"}`,
		`{"target":"strip","index":0,"label":"` + strings.Repeat("é", maxChannelLabelLen+1) + `"}`,
		`{"target":"strip","index":0,"label":"deux\nlignes"}`,
		`{"target":"strip","index":0,"label":"x","icon":"beaucoup trop long"}`,
	} {
		if status := post(t, server, "/api/name", body); status != http.StatusBadRequest {
			t.Errorf("%s : statut %d ; attendu 400", body, status)
		}
	}
	if state := waitForStateAfterPing(t, server, stream); state.Strips[0].Label != "Micro" {
		t.Errorf("un nom refusé ne doit rien changer : %q", state.Strips[0].Label)
	}
}

// waitForStateAfterPing provoque un nouvel état (un réglage sans effet visible) et le rend :
// de quoi lire l'état courant après des demandes refusées, qui n'en publient pas.
func waitForStateAfterPing(t *testing.T, server *httptest.Server, stream *bufio.Scanner) State {
	t.Helper()
	post(t, server, "/api/set", `{"target":"strip","index":7,"param":"gain","value":-33}`)
	return waitForState(t, stream, func(state State) bool { return state.Strips[7].Gain == -33 })
}

func TestIconsAreRegieNamesOrEmojisAndOnlyALitButtonHasASecondOne(t *testing.T) {
	server, stream := startHubServer(t, ConfigStore{}, nil)
	channel := `"channels":[{"target":"strip","index":0}]`
	post(t, server, "/api/macros/save", `{"label":"Micro","kind":"mute",`+channel+`,"icon":" icon:mic ","iconOn":"icon:mic-off"}`)
	post(t, server, "/api/macros/save", `{"label":"Tousser","kind":"mute","mode":"hold",`+channel+`,"icon":"icon:mic","iconOn":"🤧"}`)
	// Un bouton à impulsion ne s'allume pas : son icône d'état allumé n'est pas gardée.
	post(t, server, "/api/macros/save", `{"label":"Niveau","kind":"gain","gain":-6,`+channel+`,"icon":"🎚️","iconOn":"icon:sliders"}`)
	state := waitForState(t, stream, func(state State) bool { return len(state.Macros) == 3 })
	if toggle := state.Macros[0]; toggle.Icon != "icon:mic" || toggle.IconOn != "icon:mic-off" {
		t.Errorf("deux positions : icône %q, allumée %q", toggle.Icon, toggle.IconOn)
	}
	if held := state.Macros[1]; held.Icon != "icon:mic" || held.IconOn != "🤧" {
		t.Errorf("maintenu : icône %q, allumée %q", held.Icon, held.IconOn)
	}
	if pulse := state.Macros[2]; pulse.Icon != "🎚️" || pulse.IconOn != "" {
		t.Errorf("impulsion : icône %q, allumée %q", pulse.Icon, pulse.IconOn)
	}

	// Une voie porte les mêmes icônes.
	post(t, server, "/api/name", `{"target":"strip","index":1,"label":"Musique","icon":"icon:music"}`)
	waitForState(t, stream, func(state State) bool { return state.Strips[1].Icon == "icon:music" })

	for _, icon := range []string{"icon:", "icon:Mic", "icon:../mic", "icon:mic off", "icon:<svg>", "icon:" + strings.Repeat("a", 25), "bien trop long"} {
		body := `{"label":"x","kind":"mute",` + channel + `,"icon":"` + icon + `"}`
		if status := post(t, server, "/api/macros/save", body); status != http.StatusBadRequest {
			t.Errorf("icône %q : statut %d ; attendu 400", icon, status)
		}
		body = `{"label":"x","kind":"mute",` + channel + `,"iconOn":"` + icon + `"}`
		if status := post(t, server, "/api/macros/save", body); status != http.StatusBadRequest {
			t.Errorf("icône allumée %q : statut %d ; attendu 400", icon, status)
		}
		if status := post(t, server, "/api/name", `{"target":"strip","index":1,"label":"x","icon":"`+icon+`"}`); status != http.StatusBadRequest {
			t.Errorf("icône de voie %q : statut %d ; attendu 400", icon, status)
		}
	}
}

func TestButtonLookIsSavedFromClosedListsAndAButtonIsDuplicated(t *testing.T) {
	server, stream := startHubServer(t, ConfigStore{}, nil)
	original := `{"label":"Silence","kind":"mute","channels":[{"target":"strip","index":0}],"icon":"🔇","color":"red","colorOn":"#12ab9f","display":"icon","size":"fit"}`
	if status := post(t, server, "/api/macros/save", original); status != http.StatusNoContent {
		t.Fatalf("déclaration : statut %d", status)
	}
	state := waitForState(t, stream, func(state State) bool { return len(state.Macros) == 1 })
	if look := state.Macros[0]; look.Display != "icon" || look.Size != "fit" || look.ColorOn != "#12ab9f" || look.Color != "red" {
		t.Errorf("apparence enregistrée : %+v", look)
	}

	// Dupliquer, c'est enregistrer le même bouton sans identifiant : il en reçoit un neuf.
	post(t, server, "/api/macros/save", strings.Replace(original, `"label":"Silence"`, `"label":"Silence (copie)"`, 1))
	state = waitForState(t, stream, func(state State) bool { return len(state.Macros) == 2 })
	if copied := state.Macros[1]; copied.ID == state.Macros[0].ID || copied.Label != "Silence (copie)" || copied.Display != "icon" || copied.Kind != macroKindMute {
		t.Errorf("copie inattendue : %+v", copied)
	}

	// Revenir au réglage d'origine : champs vides.
	post(t, server, "/api/macros/save", `{"id":1,"label":"Silence","kind":"mute","channels":[{"target":"strip","index":0}]}`)
	state = waitForState(t, stream, func(state State) bool { return state.Macros[0].Display == "" })
	if plain := state.Macros[0]; plain.Size != "" || plain.ColorOn != "" {
		t.Errorf("apparence d'origine : %+v", plain)
	}

	for _, body := range []string{
		`{"index":1,"label":"x","display":"hidden"}`,
		`{"index":1,"label":"x","size":"huge"}`,
		`{"index":1,"label":"x","size":"40px"}`,
		`{"index":1,"label":"x","colorOn":"url(x)"}`,
	} {
		if status := post(t, server, "/api/macros/save", body); status != http.StatusBadRequest {
			t.Errorf("%s : statut %d ; attendu 400", body, status)
		}
	}
}

func TestAStepButtonMovesItsChannelsOneNotchPerPress(t *testing.T) {
	server, stream := startHubServer(t, ConfigStore{}, nil)
	channels := `"channels":[{"target":"strip","index":0},{"target":"bus","index":1}]`
	post(t, server, "/api/set", `{"target":"strip","index":0,"param":"gain","value":-10}`)
	post(t, server, "/api/set", `{"target":"bus","index":1,"param":"gain","value":10.5}`)
	if status := post(t, server, "/api/macros/save", `{"label":"Plus fort","kind":"step","step":3.2,"mode":"toggle",`+channels+`}`); status != http.StatusNoContent {
		t.Fatalf("déclaration : statut %d", status)
	}
	post(t, server, "/api/macros/save", `{"label":"Moins fort","kind":"step","step":-6,`+channels+`}`)
	state := waitForState(t, stream, func(state State) bool { return len(state.Macros) == 2 })
	// Le cran se compte en demi-décibels ; le bouton est une impulsion, jamais allumé.
	if up := state.Macros[0]; up.Step != 3 || up.Mode != macroPulse || up.On || len(up.Channels) != 2 {
		t.Errorf("bouton « un cran » : %+v", up)
	}

	// Deux appuis rapprochés font deux crans, même si Voicemeeter n'a pas encore redit le premier.
	for range 2 {
		if status := post(t, server, "/api/macros/trigger", `{"id":1,"on":true}`); status != http.StatusNoContent {
			t.Fatalf("appui : statut %d", status)
		}
	}
	// La sortie s'arrête au haut du fader.
	state = waitForState(t, stream, func(state State) bool { return state.Strips[0].Gain == -4 })
	if state.Buses[1].Gain != GainMax {
		t.Errorf("sortie après deux crans : %v dB ; attendu %v", state.Buses[1].Gain, GainMax)
	}
	post(t, server, "/api/macros/trigger", `{"id":2,"on":true}`)
	waitForState(t, stream, func(state State) bool { return state.Strips[0].Gain == -10 && state.Buses[1].Gain == 6 })

	for _, body := range []string{
		`{"label":"x","kind":"step","step":0,` + channels + `}`,
		`{"label":"x","kind":"step","step":0.2,` + channels + `}`,
		`{"label":"x","kind":"step","step":12.5,` + channels + `}`,
		`{"label":"x","kind":"step","step":-13,` + channels + `}`,
		`{"label":"x","kind":"step","step":3}`,
	} {
		if status := post(t, server, "/api/macros/save", body); status != http.StatusBadRequest {
			t.Errorf("%s : statut %d ; attendu 400", body, status)
		}
	}
}
