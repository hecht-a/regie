package main

import (
	"bufio"
	"context"
	"encoding/json"
	"io/fs"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"slices"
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
	assets, err := fs.Sub(embedded, "web")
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
	assets, _ := fs.Sub(embedded, "web")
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

func TestMacroButtonsAreDeclaredTriggeredAndRemoved(t *testing.T) {
	remote := newDemoRemote()
	store := ConfigStore{path: filepath.Join(t.TempDir(), "config.json")}
	hub, err := NewHub(remote, store)
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	go hub.Run(ctx)
	assets, _ := fs.Sub(embedded, "web")
	server := httptest.NewServer((&Server{hub: hub, token: testToken, port: "8787", assets: assets}).Handler())
	t.Cleanup(func() {
		server.Close()
		cancel()
		<-hub.done
	})
	stream := openStream(t, server)
	waitForState(t, stream, func(State) bool { return true })

	for _, body := range []string{`{"index":3,"label":" Micro coupé ","toggle":true}`, `{"index":7,"label":"Jingle","toggle":false}`} {
		if status := post(t, server, "/api/macros/save", body); status != http.StatusNoContent {
			t.Fatalf("déclaration %s : statut %d", body, status)
		}
	}
	state := waitForState(t, stream, func(state State) bool { return len(state.Macros) == 2 })
	if first := state.Macros[0]; first.Index != 3 || first.Label != "Micro coupé" || !first.Toggle || first.On {
		t.Errorf("premier bouton inattendu : %+v", first)
	}

	// Bouton à deux positions : il prend l'état demandé et l'interface le voit.
	if status := post(t, server, "/api/macros/trigger", `{"index":3,"on":true}`); status != http.StatusNoContent {
		t.Fatalf("bascule : statut %d", status)
	}
	waitForState(t, stream, func(state State) bool { return state.Macros[0].On })
	post(t, server, "/api/macros/trigger", `{"index":3,"on":false}`)
	waitForState(t, stream, func(state State) bool { return !state.Macros[0].On })

	// Bouton à impulsion : enfoncé puis relâché par le serveur.
	if status := post(t, server, "/api/macros/trigger", `{"index":7,"on":true}`); status != http.StatusNoContent {
		t.Fatalf("impulsion : statut %d", status)
	}
	waitForState(t, stream, func(state State) bool { return state.Macros[1].On })
	waitForState(t, stream, func(state State) bool { return !state.Macros[1].On })

	refused := map[string]string{
		"/api/macros/trigger": `{"index":12,"on":true}`,                  // bouton non déclaré
		"/api/macros/save":    `{"index":80,"label":"x","toggle":false}`, // numéro hors limites
		"/api/macros/delete":  `{"index":12}`,
	}
	for path, body := range refused {
		if status := post(t, server, path, body); status != http.StatusBadRequest {
			t.Errorf("%s %s : statut %d ; attendu 400", path, body, status)
		}
	}
	if status := post(t, server, "/api/macros/save", `{"index":5,"label":"","toggle":false}`); status != http.StatusBadRequest {
		t.Errorf("libellé vide : statut %d", status)
	}

	if status := post(t, server, "/api/macros/delete", `{"index":3}`); status != http.StatusNoContent {
		t.Fatalf("suppression : statut %d", status)
	}
	waitForState(t, stream, func(state State) bool { return len(state.Macros) == 1 && state.Macros[0].Index == 7 })
	saved, err := store.Load()
	if err != nil || len(saved.Macros) != 1 || saved.Macros[0].Label != "Jingle" {
		t.Errorf("configuration enregistrée : %+v, %v", saved.Macros, err)
	}

	cancel()
	<-hub.done // le hub est arrêté : lire le simulateur ne fait plus concurrence à sa goroutine
	want := []string{"3=1", "3=0", "7=1", "7=0"}
	if !slices.Equal(remote.macroLog, want) {
		t.Errorf("commandes reçues par MacroButtons : %v ; attendu %v", remote.macroLog, want)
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
	if err := hub.SaveMacro(ctx, Macro{Index: 9, Label: "Applaudissements"}); err != nil {
		t.Fatal(err)
	}
	if err := hub.TriggerMacro(ctx, 9, true); err != nil {
		t.Fatal(err)
	}
	cancel() // arrêt immédiat, avant l'échéance de relâchement
	<-hub.done
	if want := []string{"9=1", "9=0"}; !slices.Equal(remote.macroLog, want) {
		t.Errorf("commandes reçues : %v ; attendu %v (le bouton ne doit pas rester enfoncé)", remote.macroLog, want)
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
