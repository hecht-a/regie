package main

import (
	"bufio"
	"context"
	"encoding/json"
	"io"
	"io/fs"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"slices"
	"strconv"
	"strings"
	"testing"
	"time"
)

const testToken = "jetondetest"

// startServer lance le serveur complet sur un Voicemeeter simulé, sans fichier de configuration.
func startServer(t *testing.T) *httptest.Server {
	t.Helper()
	return startServerWithStore(t, ConfigStore{})
}

func startServerWithStore(t *testing.T, store ConfigStore) *httptest.Server {
	t.Helper()
	ctx, cancel := context.WithCancel(context.Background())
	hub, err := NewHub(newDemoRemote(), store)
	if err != nil {
		t.Fatal(err)
	}
	go hub.Run(ctx)
	assets, err := fs.Sub(embedded, "web/dist")
	if err != nil {
		t.Fatal(err)
	}
	server := httptest.NewServer((&Server{hub: hub, token: testToken, port: "8787", assets: assets}).Handler())
	t.Cleanup(func() {
		server.Close()
		cancel()
		<-hub.done
	})
	return server
}

func request(t *testing.T, method, url, contentType, body string, authenticated bool) *http.Response {
	t.Helper()
	req, err := http.NewRequest(method, url, strings.NewReader(body))
	if err != nil {
		t.Fatal(err)
	}
	if contentType != "" {
		req.Header.Set("Content-Type", contentType)
	}
	if authenticated {
		req.AddCookie(&http.Cookie{Name: tokenCookie, Value: testToken})
	}
	response, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { response.Body.Close() })
	return response
}

// nextEvent lit le flux jusqu'au prochain événement du nom demandé.
func nextEvent(t *testing.T, stream *bufio.Scanner, name string) string {
	t.Helper()
	current := ""
	for stream.Scan() {
		line := stream.Text()
		switch {
		case strings.HasPrefix(line, "event: "):
			current = strings.TrimPrefix(line, "event: ")
		case strings.HasPrefix(line, "data: ") && current == name:
			return strings.TrimPrefix(line, "data: ")
		}
	}
	t.Fatalf("flux terminé avant l'événement %q : %v", name, stream.Err())
	return ""
}

func TestPageSetsTheAccessCookieOnlyWithTheRightToken(t *testing.T) {
	server := startServer(t)
	granted := request(t, http.MethodGet, server.URL+"/?k="+testToken, "", "", false)
	if granted.StatusCode != http.StatusOK || len(granted.Cookies()) != 1 || granted.Cookies()[0].Value != testToken {
		t.Fatalf("lien complet : statut %d, cookies %v", granted.StatusCode, granted.Cookies())
	}
	if cookie := granted.Cookies()[0]; !cookie.HttpOnly || cookie.SameSite != http.SameSiteStrictMode {
		t.Errorf("le cookie doit être HttpOnly et SameSite=Strict : %+v", cookie)
	}
	refused := request(t, http.MethodGet, server.URL+"/?k=mauvais", "", "", false)
	if len(refused.Cookies()) != 0 {
		t.Errorf("un mauvais code ne doit poser aucun cookie : %v", refused.Cookies())
	}
}

func TestApiRefusesRequestsWithoutTheCookie(t *testing.T) {
	server := startServer(t)
	body := `{"target":"strip","index":0,"param":"mute","value":1}`
	for _, path := range []string{"/api/events", "/api/info"} {
		if response := request(t, http.MethodGet, server.URL+path, "", "", false); response.StatusCode != http.StatusUnauthorized {
			t.Errorf("GET %s sans cookie : statut %d", path, response.StatusCode)
		}
	}
	if response := request(t, http.MethodPost, server.URL+"/api/set", "application/json", body, false); response.StatusCode != http.StatusUnauthorized {
		t.Errorf("POST /api/set sans cookie : statut %d", response.StatusCode)
	}
}

func TestSetRejectsBadRequests(t *testing.T) {
	server := startServer(t)
	stream := openStream(t, server)
	nextEvent(t, stream, "levels") // le simulateur est connecté

	cases := []struct {
		name, contentType, body string
		status                  int
	}{
		{"formulaire d'un autre site", "text/plain", `{"target":"strip","index":0,"param":"mute","value":1}`, http.StatusUnsupportedMediaType},
		{"JSON illisible", "application/json", `{"target":`, http.StatusBadRequest},
		{"champ inconnu", "application/json", `{"target":"strip","index":0,"param":"mute","value":1,"script":"x"}`, http.StatusBadRequest},
		{"index hors limites", "application/json", `{"target":"strip","index":99,"param":"mute","value":1}`, http.StatusBadRequest},
		{"paramètre non prévu", "application/json", `{"target":"strip","index":0,"param":"label","value":1}`, http.StatusBadRequest},
		{"routage vers un bus inconnu", "application/json", `{"target":"strip","index":0,"param":"route","route":"Z9","value":1}`, http.StatusBadRequest},
	}
	for _, test := range cases {
		t.Run(test.name, func(t *testing.T) {
			response := request(t, http.MethodPost, server.URL+"/api/set", test.contentType, test.body, true)
			if response.StatusCode != test.status {
				t.Fatalf("statut %d ; attendu %d", response.StatusCode, test.status)
			}
		})
	}
}

func openStream(t *testing.T, server *httptest.Server) *bufio.Scanner {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	t.Cleanup(cancel)
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, server.URL+"/api/events", nil)
	if err != nil {
		t.Fatal(err)
	}
	req.AddCookie(&http.Cookie{Name: tokenCookie, Value: testToken})
	response, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { response.Body.Close() })
	if response.StatusCode != http.StatusOK {
		t.Fatalf("flux d'événements : statut %d", response.StatusCode)
	}
	return bufio.NewScanner(response.Body)
}

func TestSettingsReachVoicemeeterAndComeBackInTheStream(t *testing.T) {
	server := startServer(t)
	stream := openStream(t, server)

	var state State
	for !state.Connected { // le premier événement peut précéder la connexion
		if err := json.Unmarshal([]byte(nextEvent(t, stream, "state")), &state); err != nil {
			t.Fatal(err)
		}
	}
	if state.Title != "Voicemeeter Potato" || state.Strips[0].Gain != 0 || state.Buses[0].Mute {
		t.Fatalf("état initial inattendu : %+v", state)
	}

	commands := []string{
		`{"target":"strip","index":0,"param":"gain","value":-7.5}`,
		`{"target":"bus","index":0,"param":"mute","value":1}`,
		`{"target":"strip","index":1,"param":"solo","value":1}`,
		`{"target":"strip","index":1,"param":"route","route":"B3","value":1}`,
	}
	for _, command := range commands {
		if response := request(t, http.MethodPost, server.URL+"/api/set", "application/json", command, true); response.StatusCode != http.StatusNoContent {
			t.Fatalf("commande %s : statut %d", command, response.StatusCode)
		}
	}
	for state.Strips[0].Gain != -7.5 || !state.Buses[0].Mute || !state.Strips[1].Solo || !state.Strips[1].Routes[7] {
		if err := json.Unmarshal([]byte(nextEvent(t, stream, "state")), &state); err != nil {
			t.Fatal(err)
		}
	}

	var levels Levels
	if err := json.Unmarshal([]byte(nextEvent(t, stream, "levels")), &levels); err != nil {
		t.Fatal(err)
	}
	if len(levels.Strips) != 8 || levels.Buses[0] != -600 {
		t.Errorf("niveaux inattendus après le mute du bus A1 : %+v", levels)
	}
}

func TestInfoGivesPhoneLinksToTheLocalBrowser(t *testing.T) {
	server := startServer(t)
	response := request(t, http.MethodGet, server.URL+"/api/info", "", "", true)
	var info map[string][]pairingLink
	if err := json.NewDecoder(response.Body).Decode(&info); err != nil {
		t.Fatal(err)
	}
	for _, link := range info["links"] {
		if !strings.HasPrefix(link.URL, "http://") || !strings.HasSuffix(link.URL, ":8787/?k="+testToken) {
			t.Errorf("lien inattendu : %s", link.URL)
		}
		if size := len(link.QR); size < 21 || len(link.QR[0]) != size {
			t.Errorf("QR code absent ou non carré pour %s : %d lignes", link.URL, size)
		}
	}
}

func post(t *testing.T, server *httptest.Server, path, body string) int {
	t.Helper()
	return request(t, http.MethodPost, server.URL+path, "application/json", body, true).StatusCode
}

// waitForState lit le flux jusqu'à un état connecté qui satisfait la condition.
func waitForState(t *testing.T, stream *bufio.Scanner, satisfied func(State) bool) State {
	t.Helper()
	for {
		var state State
		if err := json.Unmarshal([]byte(nextEvent(t, stream, "state")), &state); err != nil {
			t.Fatal(err)
		}
		if state.Connected && satisfied(state) {
			return state
		}
	}
}

func TestHiddenChannelsAreFlaggedAndPersisted(t *testing.T) {
	store := ConfigStore{path: filepath.Join(t.TempDir(), "config.json")}
	server := startServerWithStore(t, store)
	stream := openStream(t, server)
	waitForState(t, stream, func(State) bool { return true })

	if status := post(t, server, "/api/visibility", `{"strips":[3,2,3],"buses":[4]}`); status != http.StatusNoContent {
		t.Fatalf("masquage : statut %d", status)
	}
	state := waitForState(t, stream, func(state State) bool { return state.Strips[2].Hidden })
	if !state.Strips[3].Hidden || state.Strips[0].Hidden || !state.Buses[4].Hidden || state.Buses[0].Hidden {
		t.Errorf("voies masquées inattendues : %+v %+v", state.Strips, state.Buses)
	}
	saved, err := store.Load()
	if err != nil || !slices.Equal(saved.HiddenStrips, []int{2, 3}) || !slices.Equal(saved.HiddenBuses, []int{4}) {
		t.Errorf("configuration enregistrée : %+v, %v", saved, err)
	}
	if status := post(t, server, "/api/visibility", `{"strips":[8],"buses":[]}`); status != http.StatusBadRequest {
		t.Errorf("index hors limites : statut %d", status)
	}
}

func TestScenesAreSavedRecalledAndDeleted(t *testing.T) {
	store := ConfigStore{path: filepath.Join(t.TempDir(), "config.json")}
	server := startServerWithStore(t, store)
	stream := openStream(t, server)
	initial := waitForState(t, stream, func(State) bool { return true })

	if status := post(t, server, "/api/scenes/save", `{"name":"  Jeu  "}`); status != http.StatusNoContent {
		t.Fatalf("enregistrement : statut %d", status)
	}
	waitForState(t, stream, func(state State) bool { return slices.Equal(state.Scenes, []string{"Jeu"}) })

	// On dérègle tout, puis on rappelle la scène.
	changes := []string{
		`{"target":"strip","index":0,"param":"gain","value":-30}`,
		`{"target":"strip","index":0,"param":"mute","value":1}`,
		`{"target":"strip","index":0,"param":"route","route":"A1","value":0}`,
		`{"target":"strip","index":0,"param":"solo","value":1}`,
		`{"target":"bus","index":1,"param":"gain","value":5}`,
		`{"target":"strip","index":1,"param":"send","effect":"reverb","value":0}`,
		`{"target":"bus","index":0,"param":"return","effect":"reverb","value":9}`,
	}
	for _, change := range changes {
		if status := post(t, server, "/api/set", change); status != http.StatusNoContent {
			t.Fatalf("%s : statut %d", change, status)
		}
	}
	waitForState(t, stream, func(state State) bool { return state.Buses[1].Gain == 5 && state.Strips[0].Solo })
	if status := post(t, server, "/api/scenes/apply", `{"name":"Jeu"}`); status != http.StatusNoContent {
		t.Fatalf("rappel : statut %d", status)
	}
	restored := waitForState(t, stream, func(state State) bool { return state.Buses[1].Gain == initial.Buses[1].Gain })
	strip := restored.Strips[0]
	if strip.Gain != initial.Strips[0].Gain || strip.Mute || !slices.Equal(strip.Routes, initial.Strips[0].Routes) {
		t.Errorf("strip non restauré : %+v", strip)
	}
	if !slices.Equal(restored.Strips[1].Sends, initial.Strips[1].Sends) || !slices.Equal(restored.Buses[0].Returns, initial.Buses[0].Returns) {
		t.Errorf("effets non restaurés : %v %v", restored.Strips[1].Sends, restored.Buses[0].Returns)
	}
	if !strip.Solo {
		t.Error("le solo ne fait pas partie d'une scène : il ne doit pas être modifié")
	}

	saved, err := store.Load()
	if err != nil || len(saved.Scenes) != 1 || len(saved.Scenes[0].Strips) != 8 || len(saved.Scenes[0].Buses) != 8 {
		t.Fatalf("scène enregistrée : %+v, %v", saved.Scenes, err)
	}
	for name, status := range map[string]int{`{"name":""}`: 400, `{"name":"` + strings.Repeat("x", 25) + `"}`: 400} {
		if got := post(t, server, "/api/scenes/save", name); got != status {
			t.Errorf("nom %s : statut %d ; attendu %d", name, got, status)
		}
	}
	if status := post(t, server, "/api/scenes/apply", `{"name":"Inconnue"}`); status != http.StatusBadRequest {
		t.Errorf("scène inconnue : statut %d", status)
	}
	if status := post(t, server, "/api/scenes/delete", `{"name":"Jeu"}`); status != http.StatusNoContent {
		t.Fatalf("suppression : statut %d", status)
	}
	waitForState(t, stream, func(state State) bool { return len(state.Scenes) == 0 })
}

func TestASceneIsRenamedWithTheButtonsThatUseIt(t *testing.T) {
	server := startServerWithStore(t, ConfigStore{path: filepath.Join(t.TempDir(), "config.json")})
	stream := openStream(t, server)
	waitForState(t, stream, func(State) bool { return true }) // une scène ne s'enregistre qu'une fois Voicemeeter joint
	post(t, server, "/api/scenes/save", `{"name":"Calme"}`)
	post(t, server, "/api/scenes/save", `{"name":"Jeu"}`)
	waitForState(t, stream, func(state State) bool { return state.ActiveScene == "Jeu" })
	for _, button := range []string{
		`{"label":"Rappel","kind":"scene","scene":"Jeu"}`,
		`{"index":1,"label":"Manette","mode":"pulse","showIf":"scene","showScene":"Jeu"}`,
	} {
		if status := post(t, server, "/api/macros/save", button); status != http.StatusNoContent {
			t.Fatalf("bouton %s : statut %d", button, status)
		}
	}
	waitForState(t, stream, func(state State) bool { return len(state.Macros) == 2 })

	if status := post(t, server, "/api/scenes/rename", `{"name":"Jeu","to":"  Soirée  "}`); status != http.StatusNoContent {
		t.Fatalf("renommage : statut %d", status)
	}
	state := waitForState(t, stream, func(state State) bool { return slices.Equal(state.Scenes, []string{"Calme", "Soirée"}) })
	if state.ActiveScene != "Soirée" {
		t.Errorf("scène active : %q ; elle doit suivre le nouveau nom", state.ActiveScene)
	}
	if recall := macroByLabel(t, state, "Rappel"); recall.Scene != "Soirée" {
		t.Errorf("bouton de rappel : scène %q", recall.Scene)
	}
	if shown := macroByLabel(t, state, "Manette"); shown.ShowScene != "Soirée" || shown.Dormant {
		t.Errorf("bouton conditionnel : %+v", shown)
	}
	// Le bouton rappelle toujours la scène, sous son nouveau nom.
	if status := post(t, server, "/api/macros/trigger", `{"id":`+strconv.Itoa(macroByLabel(t, state, "Rappel").ID)+`,"on":true}`); status != http.StatusNoContent {
		t.Errorf("rappel après renommage : statut %d", status)
	}

	for body, reason := range map[string]string{
		`{"name":"Soirée","to":"Calme"}`:  "nom déjà pris",
		`{"name":"Absente","to":"Autre"}`: "scène inconnue",
		`{"name":"Soirée","to":"   "}`:    "nom vide",
	} {
		if status := post(t, server, "/api/scenes/rename", body); status != http.StatusBadRequest {
			t.Errorf("%s : statut %d ; attendu 400", reason, status)
		}
	}
	// Renommer une scène sous son propre nom ne change rien.
	if status := post(t, server, "/api/scenes/rename", `{"name":"Soirée","to":"Soirée"}`); status != http.StatusNoContent {
		t.Errorf("même nom : statut %d", status)
	}
}

func TestConfigurationSurvivesARestart(t *testing.T) {
	store := ConfigStore{path: filepath.Join(t.TempDir(), "config.json")}
	first := startServerWithStore(t, store)
	stream := openStream(t, first)
	waitForState(t, stream, func(State) bool { return true })
	post(t, first, "/api/visibility", `{"strips":[1],"buses":[]}`)
	post(t, first, "/api/scenes/save", `{"name":"Stream"}`)
	waitForState(t, stream, func(state State) bool { return len(state.Scenes) == 1 && state.Strips[1].Hidden })

	second := startServerWithStore(t, store)
	state := waitForState(t, openStream(t, second), func(State) bool { return true })
	if !state.Strips[1].Hidden || !slices.Equal(state.Scenes, []string{"Stream"}) {
		t.Errorf("configuration perdue au redémarrage : masqué=%v scènes=%v", state.Strips[1].Hidden, state.Scenes)
	}
}

func TestRestartEngineSendsTheCommandToVoicemeeter(t *testing.T) {
	remote := newDemoRemote()
	hub, err := NewHub(remote, ConfigStore{})
	if err != nil {
		t.Fatal(err)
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

	if status := post(t, server, "/api/engine/restart", `{}`); status != http.StatusServiceUnavailable {
		t.Errorf("avant la connexion à Voicemeeter : statut %d ; attendu 503", status)
	}
	waitForState(t, openStream(t, server), func(State) bool { return true })
	if status := post(t, server, "/api/engine/restart", `{}`); status != http.StatusNoContent {
		t.Fatalf("redémarrage : statut %d", status)
	}
	if response := request(t, http.MethodPost, server.URL+"/api/engine/restart", "application/json", `{}`, false); response.StatusCode != http.StatusUnauthorized {
		t.Errorf("sans cookie : statut %d", response.StatusCode)
	}
	cancel()
	<-hub.done // le hub est arrêté : lire le simulateur ne fait plus concurrence à sa goroutine
	if remote.restarts != 1 {
		t.Errorf("%d redémarrage(s) reçu(s) par Voicemeeter ; attendu 1", remote.restarts)
	}
}

func TestEventStreamAsksForAFastReconnection(t *testing.T) {
	server := startServer(t)
	stream := openStream(t, server)
	if !stream.Scan() || stream.Text() != "retry: 1000" {
		t.Errorf("première ligne du flux : %q ; attendu le délai de reconnexion", stream.Text())
	}
}

// startMacroServer lance un hub de démonstration et son serveur, flux d'événements ouvert.
func startMacroServer(t *testing.T, store ConfigStore) (*demoRemote, *httptest.Server, *bufio.Scanner, func()) {
	t.Helper()
	remote := newDemoRemote()
	hub, err := NewHub(remote, store)
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	go hub.Run(ctx)
	assets, _ := fs.Sub(embedded, "web/dist")
	server := httptest.NewServer((&Server{hub: hub, token: testToken, port: "8787", assets: assets}).Handler())
	stopped := false
	// stop arrête le hub : lire ensuite le simulateur ne fait plus concurrence à sa goroutine.
	stop := func() {
		if !stopped {
			stopped = true
			cancel()
			<-hub.done
		}
	}
	t.Cleanup(func() {
		server.Close()
		stop()
	})
	stream := openStream(t, server)
	waitForState(t, stream, func(State) bool { return true })
	return remote, server, stream, stop
}

func TestMacroButtonsAreDeclaredTriggeredAndRemoved(t *testing.T) {
	store := ConfigStore{path: filepath.Join(t.TempDir(), "config.json")}
	remote, server, stream, stop := startMacroServer(t, store)

	for _, body := range []string{
		`{"index":3,"label":" Micro coupé ","mode":"toggle","color":"red","icon":"🎤","wide":true,"group":" Voix ","confirm":true}`,
		`{"index":7,"label":"Jingle","mode":"pulse","color":"#12ab9f"}`,
	} {
		if status := post(t, server, "/api/macros/save", body); status != http.StatusNoContent {
			t.Fatalf("déclaration %s : statut %d", body, status)
		}
	}
	state := waitForState(t, stream, func(state State) bool { return len(state.Macros) == 2 })
	want := Macro{ID: 1, Index: 3, Label: "Micro coupé", Mode: macroToggle, Color: "red", Icon: "🎤", Wide: true, Group: "Voix", Confirm: true}
	if first := state.Macros[0]; !reflect.DeepEqual(first.Macro, want) || first.On {
		t.Errorf("premier bouton : %+v ; attendu %+v", first, want)
	}
	if second := state.Macros[1]; second.ID != 2 || second.Color != "#12ab9f" {
		t.Errorf("second bouton inattendu : %+v", second)
	}

	// Bouton à deux positions : il prend l'état demandé et l'interface le voit.
	if status := post(t, server, "/api/macros/trigger", `{"id":1,"on":true}`); status != http.StatusNoContent {
		t.Fatalf("bascule : statut %d", status)
	}
	waitForState(t, stream, func(state State) bool { return state.Macros[0].On })
	post(t, server, "/api/macros/trigger", `{"id":1,"on":false}`)
	waitForState(t, stream, func(state State) bool { return !state.Macros[0].On })

	// Bouton à impulsion : enfoncé puis relâché par le serveur.
	if status := post(t, server, "/api/macros/trigger", `{"id":2,"on":true}`); status != http.StatusNoContent {
		t.Fatalf("impulsion : statut %d", status)
	}
	waitForState(t, stream, func(state State) bool { return state.Macros[1].On })
	waitForState(t, stream, func(state State) bool { return !state.Macros[1].On })

	// Modification : même identifiant, autre numéro et autre libellé.
	if status := post(t, server, "/api/macros/save", `{"id":2,"index":8,"label":"Générique","mode":"pulse"}`); status != http.StatusNoContent {
		t.Fatalf("modification : statut %d", status)
	}
	state = waitForState(t, stream, func(state State) bool { return state.Macros[1].Index == 8 })
	if edited := state.Macros[1]; len(state.Macros) != 2 || edited.ID != 2 || edited.Label != "Générique" || edited.Color != "" {
		t.Errorf("bouton modifié inattendu : %+v (%d boutons)", edited, len(state.Macros))
	}

	// Essai d'un numéro non déclaré, puis nouvel ordre.
	if status := post(t, server, "/api/macros/test", `{"index":40}`); status != http.StatusNoContent {
		t.Fatalf("essai : statut %d", status)
	}
	if status := post(t, server, "/api/macros/order", `{"order":[2,1]}`); status != http.StatusNoContent {
		t.Fatalf("ordre : statut %d", status)
	}
	waitForState(t, stream, func(state State) bool { return state.Macros[0].ID == 2 && state.Macros[1].ID == 1 })

	refused := map[string]string{
		`{"id":12,"on":true}`: "/api/macros/trigger", // bouton non déclaré
		`{"id":12}`:           "/api/macros/delete",
		`{"id":12,"index":1,"label":"x","mode":"pulse"}`:                           "/api/macros/save", // identifiant inconnu
		`{"index":80,"label":"x","mode":"pulse"}`:                                  "/api/macros/save", // numéro hors limites
		`{"index":5,"label":"","mode":"pulse"}`:                                    "/api/macros/save", // libellé vide
		`{"index":5,"label":"x","mode":"double"}`:                                  "/api/macros/save", // mode inconnu
		`{"index":5,"label":"x"}`:                                                  "/api/macros/save", // mode absent
		`{"index":5,"label":"x","mode":"pulse","color":"mauve"}`:                   "/api/macros/save",
		`{"index":5,"label":"x","mode":"pulse","icon":"trop long pour une icône"}`: "/api/macros/save",
		`{"index":80}`:      "/api/macros/test",
		`{"order":[1]}`:     "/api/macros/order", // incomplet
		`{"order":[1,1]}`:   "/api/macros/order", // répété
		`{"order":[1,9]}`:   "/api/macros/order", // inconnu
		`{"order":[1,2,3]}`: "/api/macros/order",
		`{"cells":[{"id":9,"x":0,"y":0,"w":2,"h":2}]}`:                                  "/api/macros/layout", // inconnu
		`{"cells":[{"id":1,"x":0,"y":0,"w":2,"h":2},{"id":1,"x":4,"y":0,"w":2,"h":2}]}`: "/api/macros/layout", // répété
		`{"cells":[{"id":1,"x":11,"y":0,"w":2,"h":2}]}`:                                 "/api/macros/layout", // déborde à droite
		`{"cells":[{"id":1,"x":-1,"y":0,"w":2,"h":2}]}`:                                 "/api/macros/layout",
		`{"cells":[{"id":1,"x":0,"y":0,"w":0,"h":2}]}`:                                  "/api/macros/layout", // sans largeur
		`{"cells":[{"id":1,"x":0,"y":95,"w":2,"h":2}]}`:                                 "/api/macros/layout", // trop bas
		`{"cells":[{"id":1}]}`:                                                          "/api/macros/layout", // sans case
	}
	for body, path := range refused {
		if status := post(t, server, path, body); status != http.StatusBadRequest {
			t.Errorf("%s %s : statut %d ; attendu 400", path, body, status)
		}
	}

	if status := post(t, server, "/api/macros/delete", `{"id":1}`); status != http.StatusNoContent {
		t.Fatalf("suppression : statut %d", status)
	}
	waitForState(t, stream, func(state State) bool { return len(state.Macros) == 1 && state.Macros[0].ID == 2 })
	saved, err := store.Load()
	if err != nil || len(saved.Macros) != 1 || saved.Macros[0].Label != "Générique" {
		t.Errorf("configuration enregistrée : %+v, %v", saved.Macros, err)
	}
	// Un identifiant libéré n'est pas redonné au bouton suivant tant qu'un plus grand existe.
	post(t, server, "/api/macros/save", `{"index":1,"label":"Nouveau","mode":"pulse"}`)
	waitForState(t, stream, func(state State) bool { return len(state.Macros) == 2 && state.Macros[1].ID == 3 })

	stop()
	wantLog := []string{"3=1", "3=0", "7=1", "7=0", "40=1", "40=0"}
	if !slices.Equal(remote.macroLog, wantLog) {
		t.Errorf("commandes reçues par MacroButtons : %v ; attendu %v", remote.macroLog, wantLog)
	}
}

func TestMacroButtonsAreArrangedOnTheGrid(t *testing.T) {
	store := ConfigStore{path: filepath.Join(t.TempDir(), "config.json")}
	_, server, stream, stop := startMacroServer(t, store)
	defer stop()

	// Un bouton déclaré sans place choisie n'est pas rangé : il suit le placement automatique.
	// (La place choisie en glissant depuis le tiroir : TestANewButtonCanBeBornAtAChosenPlace.)
	for _, body := range []string{
		`{"index":3,"label":"Micro","mode":"toggle"}`,
		`{"index":7,"label":"Jingle","mode":"pulse"}`,
		`{"index":9,"label":"Pause","mode":"pulse"}`,
	} {
		if status := post(t, server, "/api/macros/save", body); status != http.StatusNoContent {
			t.Fatalf("déclaration %s : statut %d", body, status)
		}
	}
	state := waitForState(t, stream, func(state State) bool { return len(state.Macros) == 3 })
	for _, macro := range state.Macros {
		if macro.Cell != (MacroCell{}) {
			t.Errorf("bouton %d rangé sans qu'on l'ait demandé : %+v", macro.ID, macro.Cell)
		}
	}

	arranged := `{"cells":[{"id":1,"x":0,"y":0,"w":4,"h":3},{"id":2,"x":10,"y":2,"w":2,"h":1}]}`
	if status := post(t, server, "/api/macros/layout", arranged); status != http.StatusNoContent {
		t.Fatalf("rangement : statut %d", status)
	}
	placed := func(state State) bool {
		return state.Macros[0].Cell == MacroCell{X: 0, Y: 0, W: 4, H: 3} &&
			state.Macros[1].Cell == MacroCell{X: 10, Y: 2, W: 2, H: 1} &&
			state.Macros[2].Cell == MacroCell{}
	}
	waitForState(t, stream, placed)

	// Modifier un bouton ne le déplace pas, changer l'ordre de la liste non plus.
	post(t, server, "/api/macros/save", `{"id":1,"index":4,"label":"Micro coupé","mode":"toggle"}`)
	post(t, server, "/api/macros/order", `{"order":[2,1,3]}`)
	state = waitForState(t, stream, func(state State) bool { return state.Macros[0].ID == 2 && state.Macros[1].Label == "Micro coupé" })
	if state.Macros[1].Cell != (MacroCell{X: 0, Y: 0, W: 4, H: 3}) || state.Macros[0].Cell != (MacroCell{X: 10, Y: 2, W: 2, H: 1}) {
		t.Errorf("cases après modification et reclassement : %+v", state.Macros)
	}
	saved, err := store.Load()
	if err != nil || saved.Macros[1].Cell != (MacroCell{X: 0, Y: 0, W: 4, H: 3}) {
		t.Errorf("rangement enregistré : %+v, %v", saved.Macros, err)
	}

	// Une liste vide remet tout le pavé en placement automatique.
	if status := post(t, server, "/api/macros/layout", `{"cells":[]}`); status != http.StatusNoContent {
		t.Fatalf("retour au placement automatique : statut %d", status)
	}
	waitForState(t, stream, func(state State) bool {
		return !slices.ContainsFunc(state.Macros, func(macro MacroState) bool { return macro.Cell != MacroCell{} })
	})
}

func TestAFullPadCanBeArranged(t *testing.T) {
	_, server, stream, stop := startMacroServer(t, ConfigStore{})
	defer stop()
	for i := range maxMacros {
		if status := post(t, server, "/api/macros/save", `{"index":`+strconv.Itoa(i)+`,"label":"Bouton","mode":"pulse"}`); status != http.StatusNoContent {
			t.Fatalf("bouton %d : statut %d", i, status)
		}
	}
	state := waitForState(t, stream, func(state State) bool { return len(state.Macros) == maxMacros })
	// Toutes les cases d'un pavé plein, avec des nombres à deux chiffres : la plus longue demande.
	cells := make([]string, len(state.Macros))
	for i, macro := range state.Macros {
		cells[i] = `{"id":` + strconv.Itoa(macro.ID) + `,"x":` + strconv.Itoa(10) + `,"y":` + strconv.Itoa(10+i) + `,"w":2,"h":1}`
	}
	if status := post(t, server, "/api/macros/layout", `{"page":"","cells":[`+strings.Join(cells, ",")+`]}`); status != http.StatusNoContent {
		t.Fatalf("rangement d'un pavé plein : statut %d", status)
	}
	waitForState(t, stream, func(state State) bool {
		return !slices.ContainsFunc(state.Macros, func(macro MacroState) bool { return macro.Cell == MacroCell{} })
	})
}

func TestHeldMacroIsReleasedOnRequestAndWhenTheTabletGoesSilent(t *testing.T) {
	remote, server, stream, stop := startMacroServer(t, ConfigStore{})
	post(t, server, "/api/macros/save", `{"index":4,"label":"Toux","mode":"hold","confirm":true}`)
	state := waitForState(t, stream, func(state State) bool { return len(state.Macros) == 1 })
	if state.Macros[0].Confirm {
		t.Error("un bouton maintenu ne demande pas de confirmation")
	}

	// Doigt posé, demande renouvelée, puis doigt levé : un seul appui, un seul relâchement.
	post(t, server, "/api/macros/trigger", `{"id":1,"on":true}`)
	waitForState(t, stream, func(state State) bool { return state.Macros[0].On })
	post(t, server, "/api/macros/trigger", `{"id":1,"on":true}`)
	post(t, server, "/api/macros/trigger", `{"id":1,"on":false}`)
	waitForState(t, stream, func(state State) bool { return !state.Macros[0].On })

	// Doigt posé puis plus de nouvelles : le serveur relâche de lui-même.
	pressed := time.Now()
	post(t, server, "/api/macros/trigger", `{"id":1,"on":true}`)
	waitForState(t, stream, func(state State) bool { return state.Macros[0].On })
	waitForState(t, stream, func(state State) bool { return !state.Macros[0].On })
	if held := time.Since(pressed); held < macroHoldTimeout || held > macroHoldTimeout+time.Second {
		t.Errorf("bouton relâché après %v ; attendu environ %v", held, macroHoldTimeout)
	}

	stop()
	if want := []string{"4=1", "4=0", "4=1", "4=0"}; !slices.Equal(remote.macroLog, want) {
		t.Errorf("commandes reçues : %v ; attendu %v", remote.macroLog, want)
	}
}

func TestActionButtonsRecallAScenesMuteChannelsAndSetLevels(t *testing.T) {
	remote, server, stream, stop := startMacroServer(t, ConfigStore{})
	post(t, server, "/api/set", `{"target":"strip","index":1,"param":"gain","value":-20}`)
	waitForState(t, stream, func(state State) bool { return state.Strips[1].Gain == -20 })
	post(t, server, "/api/scenes/save", `{"name":"Calme"}`)
	waitForState(t, stream, func(state State) bool { return len(state.Scenes) == 1 })

	for _, body := range []string{
		`{"label":"Calme","kind":"scene","scene":" Calme ","index":50,"mode":"hold"}`,
		`{"label":"Silence","kind":"mute","channels":[{"target":"strip","index":0},{"target":"bus","index":1}]}`,
		`{"label":"Fond","kind":"gain","gain":-12.34,"channels":[{"target":"strip","index":1},{"target":"strip","index":2}]}`,
	} {
		if status := post(t, server, "/api/macros/save", body); status != http.StatusNoContent {
			t.Fatalf("déclaration %s : statut %d", body, status)
		}
	}
	state := waitForState(t, stream, func(state State) bool { return len(state.Macros) == 3 })
	// Une action de Régie impose son mode et ignore le numéro de MacroButtons.
	if scene := state.Macros[0]; scene.Scene != "Calme" || scene.Mode != macroPulse || scene.Index != 0 {
		t.Errorf("bouton de scène inattendu : %+v", scene)
	}
	if mute := state.Macros[1]; mute.Mode != macroToggle || len(mute.Channels) != 2 || mute.On {
		t.Errorf("bouton de coupure inattendu : %+v", mute)
	}
	if gain := state.Macros[2]; gain.Mode != macroPulse || gain.Gain != -12.3 {
		t.Errorf("bouton de niveau inattendu : %+v", gain)
	}

	// Coupure : les deux voies d'un coup, et le bouton suit l'état du mixeur.
	post(t, server, "/api/macros/trigger", `{"id":2,"on":true}`)
	state = waitForState(t, stream, func(state State) bool { return state.Macros[1].On })
	if !state.Strips[0].Mute || !state.Buses[1].Mute || state.Strips[1].Mute {
		t.Errorf("coupures inattendues : entrée 1 %v, sortie 2 %v, entrée 2 %v", state.Strips[0].Mute, state.Buses[1].Mute, state.Strips[1].Mute)
	}
	// Une seule voie rétablie à la main : le bouton n'est plus « allumé ».
	post(t, server, "/api/set", `{"target":"bus","index":1,"param":"mute","value":0}`)
	waitForState(t, stream, func(state State) bool { return !state.Macros[1].On && state.Strips[0].Mute })
	post(t, server, "/api/macros/trigger", `{"id":2,"on":false}`)
	waitForState(t, stream, func(state State) bool { return !state.Strips[0].Mute })

	// Niveau : arrondi au dixième, appliqué aux deux voies.
	post(t, server, "/api/macros/trigger", `{"id":3,"on":true}`)
	waitForState(t, stream, func(state State) bool { return state.Strips[1].Gain == -12.3 && state.Strips[2].Gain == -12.3 })

	// Scène : rappelle le niveau enregistré ; une scène disparue est signalée.
	post(t, server, "/api/macros/trigger", `{"id":1,"on":true}`)
	waitForState(t, stream, func(state State) bool { return state.Strips[1].Gain == -20 })
	post(t, server, "/api/scenes/delete", `{"name":"Calme"}`)
	waitForState(t, stream, func(state State) bool { return len(state.Scenes) == 0 })
	if status := post(t, server, "/api/macros/trigger", `{"id":1,"on":true}`); status != http.StatusBadRequest {
		t.Errorf("scène disparue : statut %d ; attendu 400", status)
	}

	for _, body := range []string{
		`{"label":"x","kind":"script"}`,
		`{"label":"x","kind":"scene","scene":""}`,
		`{"label":"x","kind":"mute"}`,
		`{"label":"x","kind":"mute","channels":[{"target":"macro","index":0}]}`,
		`{"label":"x","kind":"mute","channels":[{"target":"strip","index":8}]}`,
		`{"label":"x","kind":"mute","channels":[{"target":"strip","index":1},{"target":"strip","index":1}]}`,
		`{"label":"x","kind":"gain","gain":13,"channels":[{"target":"strip","index":1}]}`,
	} {
		if status := post(t, server, "/api/macros/save", body); status != http.StatusBadRequest {
			t.Errorf("%s : statut %d ; attendu 400", body, status)
		}
	}

	stop()
	if len(remote.macroLog) != 0 {
		t.Errorf("une action de Régie ne doit rien demander à MacroButtons : %v", remote.macroLog)
	}
}

func TestLearningFindsTheButtonPressedInMacroButtons(t *testing.T) {
	_, server, _, _ := startMacroServer(t, ConfigStore{})
	learned := make(chan string, 1)
	go func() {
		response := request(t, http.MethodPost, server.URL+"/api/macros/learn", "application/json", "{}", true)
		defer response.Body.Close()
		body, _ := io.ReadAll(response.Body)
		learned <- strings.TrimSpace(string(body))
	}()
	// Le temps que la recherche démarre, puis un appui sur le bouton 23 : l'essai d'un
	// numéro enfonce ce bouton comme le ferait un doigt dans MacroButtons.
	time.Sleep(300 * time.Millisecond)
	if status := post(t, server, "/api/macros/test", `{"index":23}`); status != http.StatusNoContent {
		t.Fatalf("appui : statut %d", status)
	}
	select {
	case answer := <-learned:
		if answer != `{"index":23}` {
			t.Errorf("réponse : %s ; attendu le bouton 23", answer)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("aucun bouton détecté")
	}
}

func TestOlderMacroConfigurationIsMigrated(t *testing.T) {
	path := filepath.Join(t.TempDir(), "config.json")
	older := `{"macros":[{"index":3,"label":"Micro coupé","toggle":true},{"index":7,"label":"Jingle","toggle":false}]}`
	if err := os.WriteFile(path, []byte(older), 0o600); err != nil {
		t.Fatal(err)
	}
	loaded, err := ConfigStore{path: path}.Load()
	want := []Macro{{ID: 1, Index: 3, Label: "Micro coupé", Mode: macroToggle}, {ID: 2, Index: 7, Label: "Jingle", Mode: macroPulse}}
	if err != nil || !reflect.DeepEqual(loaded.Macros, want) {
		t.Errorf("boutons chargés : %+v, %v ; attendu %+v", loaded.Macros, err, want)
	}
}

func TestPendingMacroPulseIsReleasedOnShutdown(t *testing.T) {
	remote := newDemoRemote()
	hub, err := NewHub(remote, ConfigStore{})
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	go hub.Run(ctx)
	messages, unsubscribe := hub.Subscribe()
	defer unsubscribe()
	for hub.do(ctx, func() error { return nil }) == nil && !hubConnected(ctx, hub) {
		<-messages
	}
	if err := hub.SaveMacro(ctx, Macro{Index: 9, Label: "Applaudissements", Mode: macroPulse}); err != nil {
		t.Fatal(err)
	}
	if err := hub.SaveMacro(ctx, Macro{Index: 10, Label: "Toux", Mode: macroHold}); err != nil {
		t.Fatal(err)
	}
	for id := 1; id <= 2; id++ {
		if err := hub.TriggerMacro(ctx, id, true); err != nil {
			t.Fatal(err)
		}
	}
	cancel() // arrêt immédiat, avant toute échéance de relâchement
	<-hub.done
	slices.Sort(remote.macroLog)
	if want := []string{"10=0", "10=1", "9=0", "9=1"}; !slices.Equal(remote.macroLog, want) {
		t.Errorf("commandes reçues : %v ; attendu %v (aucun bouton ne doit rester enfoncé)", remote.macroLog, want)
	}
}

func hubConnected(ctx context.Context, hub *Hub) bool {
	connected := false
	_ = hub.do(ctx, func() error {
		connected = hub.connected
		return nil
	})
	return connected
}

func TestLocalNameBuildsAnMDNSHostname(t *testing.T) {
	valid := map[string]string{"MonPC": "monpc.local", "salon-01": "salon-01.local", "poste.exemple.fr": "poste.local"}
	for hostname, want := range valid {
		if got, ok := localName(hostname); !ok || got != want {
			t.Errorf("localName(%q) = %q, %v ; attendu %q", hostname, got, ok, want)
		}
	}
	for _, hostname := range []string{"", "pc de salon", "pc_salon", strings.Repeat("a", 64)} {
		if got, ok := localName(hostname); ok {
			t.Errorf("localName(%q) accepté à tort : %q", hostname, got)
		}
	}
}

func TestPairingUsesTheLocalNameUnlessIPLinksAreRequested(t *testing.T) {
	byName := (&Server{port: "8787"}).pairingHosts()
	if hostname, err := os.Hostname(); err == nil {
		if want, ok := localName(hostname); ok && !slices.Equal(byName, []string{want}) {
			t.Errorf("lien par nom : %v ; attendu uniquement %s", byName, want)
		}
	}
	for _, host := range (&Server{port: "8787", ipLinks: true}).pairingHosts() {
		if net.ParseIP(host) == nil {
			t.Errorf("avec --ip-links, %q n'est pas une adresse IP", host)
		}
	}
}

func TestOrderAndColorsAreAppliedPersistedAndValidated(t *testing.T) {
	store := ConfigStore{path: filepath.Join(t.TempDir(), "config.json")}
	server := startServerWithStore(t, store)
	stream := openStream(t, server)
	initial := waitForState(t, stream, func(State) bool { return true })
	if !slices.Equal(initial.StripOrder, []int{0, 1, 2, 3, 4, 5, 6, 7}) || initial.Strips[0].Color != "" {
		t.Fatalf("état initial : ordre %v, couleur %q", initial.StripOrder, initial.Strips[0].Color)
	}

	// Un ordre partiel suffit : les voies non citées suivent, dans l'ordre de Voicemeeter.
	if status := post(t, server, "/api/order", `{"target":"strip","order":[5,0]}`); status != http.StatusNoContent {
		t.Fatalf("ordre : statut %d", status)
	}
	post(t, server, "/api/order", `{"target":"bus","order":[7,6,5,4,3,2,1,0]}`)
	post(t, server, "/api/color", `{"target":"strip","index":5,"color":"teal"}`)
	post(t, server, "/api/color", `{"target":"bus","index":0,"color":"red"}`)
	state := waitForState(t, stream, func(state State) bool { return state.Buses[0].Color == "red" })
	if !slices.Equal(state.StripOrder, []int{5, 0, 1, 2, 3, 4, 6, 7}) || !slices.Equal(state.BusOrder, []int{7, 6, 5, 4, 3, 2, 1, 0}) {
		t.Errorf("ordres inattendus : %v et %v", state.StripOrder, state.BusOrder)
	}
	if state.Strips[5].Color != "teal" || state.Strips[0].Color != "" {
		t.Errorf("couleurs inattendues : %q et %q", state.Strips[5].Color, state.Strips[0].Color)
	}

	// Couleur libre, hors palette.
	post(t, server, "/api/color", `{"target":"strip","index":5,"color":"#12ab9f"}`)
	waitForState(t, stream, func(state State) bool { return state.Strips[5].Color == "#12ab9f" })

	post(t, server, "/api/color", `{"target":"strip","index":5,"color":""}`)
	waitForState(t, stream, func(state State) bool { return state.Strips[5].Color == "" })

	saved, err := store.Load()
	if err != nil || !slices.Equal(saved.StripOrder, []int{5, 0}) || saved.BusColors[0] != "red" || len(saved.StripColors) != 0 {
		t.Errorf("configuration enregistrée : %+v, %v", saved, err)
	}

	refused := map[string]string{
		`{"target":"strip","order":[0,0]}`:               "/api/order", // doublon
		`{"target":"strip","order":[8]}`:                 "/api/order", // hors limites
		`{"target":"macro","order":[0]}`:                 "/api/order",
		`{"target":"strip","index":0,"color":"mauve"}`:   "/api/color", // ni palette ni #rrggbb
		`{"target":"strip","index":0,"color":"#FF0000"}`: "/api/color", // majuscules refusées
		`{"target":"strip","index":0,"color":"#f00"}`:    "/api/color", // forme courte refusée
		`{"target":"strip","index":0,"color":"#12345g"}`: "/api/color",
		`{"target":"strip","index":9,"color":"red"}`:     "/api/color",
		`{"target":"ailleurs","index":0,"color":"red"}`:  "/api/color",
	}
	for body, path := range refused {
		if status := post(t, server, path, body); status != http.StatusBadRequest {
			t.Errorf("%s %s : statut %d ; attendu 400", path, body, status)
		}
	}
}

func TestCompleteOrderIgnoresUnknownChannels(t *testing.T) {
	cases := []struct {
		order []int
		count int
		want  []int
	}{
		{nil, 3, []int{0, 1, 2}},
		{[]int{2, 0}, 3, []int{2, 0, 1}},
		{[]int{7, 1, 5}, 3, []int{1, 0, 2}}, // ordre enregistré avec une édition plus grande
	}
	for _, test := range cases {
		if got := completeOrder(test.order, test.count); !slices.Equal(got, test.want) {
			t.Errorf("completeOrder(%v, %d) = %v ; attendu %v", test.order, test.count, got, test.want)
		}
	}
}
