package main

import (
	"bufio"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"slices"
	"strconv"
	"sync"
	"testing"
	"time"
)

// recordingLights note les commandes envoyées aux lumières de la démo.
type recordingLights struct {
	*demoLights
	mu   sync.Mutex
	sets []recordedSet
}

type recordedSet struct {
	ref    string
	on     bool
	color  string
	bright int
	change LightChange // la commande entière
}

func (r *recordingLights) Set(ctx context.Context, ref string, change LightChange) error {
	recorded := recordedSet{ref: ref, color: change.Color, change: change}
	if change.On != nil {
		recorded.on = *change.On
	}
	if change.Brightness != nil {
		recorded.bright = *change.Brightness
	}
	r.mu.Lock()
	r.sets = append(r.sets, recorded)
	r.mu.Unlock()
	return r.demoLights.Set(ctx, ref, change)
}

func (r *recordingLights) last(t *testing.T, count int) recordedSet {
	t.Helper()
	deadline := time.Now().Add(3 * time.Second)
	for time.Now().Before(deadline) {
		r.mu.Lock()
		if len(r.sets) >= count {
			found := r.sets[count-1]
			r.mu.Unlock()
			return found
		}
		r.mu.Unlock()
		time.Sleep(10 * time.Millisecond)
	}
	t.Fatalf("la commande n° %d n'est jamais partie", count)
	return recordedSet{}
}

func startLightsServer(t *testing.T) (*httptest.Server, *bufio.Scanner, *recordingLights) {
	t.Helper()
	lights := &recordingLights{demoLights: newDemoLights()}
	server, stream := startHubServer(t, ConfigStore{}, func(hub *Hub) {
		hub.lights = lights
		ctx, cancel := context.WithCancel(context.Background())
		t.Cleanup(cancel)
		go hub.FollowLights(ctx, 20*time.Millisecond)
	})
	return server, stream, lights
}

func readLights(t *testing.T, server *httptest.Server) LightsState {
	t.Helper()
	response := request(t, http.MethodGet, server.URL+"/api/lights", "", "", true)
	var state LightsState
	if err := json.NewDecoder(response.Body).Decode(&state); err != nil {
		t.Fatal(err)
	}
	return state
}

func pairDemoBridge(t *testing.T, server *httptest.Server) {
	t.Helper()
	body := `{"host":"` + demoBridgeHost + `"}`
	if status := post(t, server, "/api/lights/pair", body); status != http.StatusBadRequest {
		t.Fatalf("sans appui sur le bouton du pont : statut %d, 400 attendu", status)
	}
	if status := post(t, server, "/api/lights/pair", body); status != http.StatusNoContent {
		t.Fatalf("bouton pressé : statut %d", status)
	}
}

func TestLightsArePairedListedAndForgotten(t *testing.T) {
	server, _, _ := startLightsServer(t)
	if state := readLights(t, server); state.Paired || state.Targets == nil || len(state.Targets) != 0 {
		t.Fatalf("avant l'appairage : %+v", state)
	}
	if status := post(t, server, "/api/lights/pair", `{"host":"8.8.8.8"}`); status != http.StatusBadRequest {
		t.Errorf("adresse d'Internet : statut %d, 400 attendu", status)
	}
	pairDemoBridge(t, server)
	state := readLights(t, server)
	if !state.Paired || state.Bridge != demoBridgeHost || len(state.Targets) != 7 || len(state.Scenes) != 3 || state.Problem != "" {
		t.Fatalf("après l'appairage : %+v", state)
	}
	if response := request(t, http.MethodGet, server.URL+"/api/lights", "", "", false); response.StatusCode != http.StatusUnauthorized {
		t.Errorf("sans code d'accès : statut %d", response.StatusCode)
	}
	if status := post(t, server, "/api/lights/forget", `{}`); status != http.StatusNoContent {
		t.Fatalf("oubli du pont : statut %d", status)
	}
	if state := readLights(t, server); state.Paired || len(state.Targets) != 0 {
		t.Errorf("après l'oubli : %+v", state)
	}
}

func TestLightButtonsToggleRecallAndDim(t *testing.T) {
	server, stream, lights := startLightsServer(t)
	pairDemoBridge(t, server)
	desk, lounge := lightRefLight+demoID("11"), lightRefGroup+demoID("03")
	for body, wanted := range map[string]int{
		`{"label":"Bureau","kind":"light","light":"` + desk + `"}`:               http.StatusNoContent,
		`{"label":"Détente","kind":"glow","glow":"` + demoID("23") + `"}`:        http.StatusNoContent,
		`{"label":"Salon","kind":"fader","light":"` + lounge + `"}`:              http.StatusNoContent,
		`{"label":"Ailleurs","kind":"light","light":"light/../../api"}`:          http.StatusBadRequest,
		`{"label":"Sans lampe","kind":"light"}`:                                  http.StatusBadRequest,
		`{"label":"Scène libre","kind":"glow","glow":"nimporte"}`:                http.StatusBadRequest,
		`{"label":"Curseur libre","kind":"fader","light":"grouped_light/salon"}`: http.StatusBadRequest,
	} {
		if status := post(t, server, "/api/macros/save", body); status != wanted {
			t.Errorf("%s : statut %d, attendu %d", body, status, wanted)
		}
	}
	// La lampe du bureau est allumée dans la démo : son bouton l'est aussi.
	state := waitForState(t, stream, func(state State) bool {
		return len(state.Macros) == 3 && slices.ContainsFunc(state.Macros, func(macro MacroState) bool { return macro.Label == "Bureau" && macro.On })
	})
	byLabel := func(state State, label string) MacroState {
		for _, macro := range state.Macros {
			if macro.Label == label {
				return macro
			}
		}
		t.Fatalf("bouton %q absent", label)
		return MacroState{}
	}
	toggle := byLabel(state, "Bureau")
	if toggle.Mode != macroToggle || byLabel(state, "Détente").Mode != macroPulse || byLabel(state, "Salon").Light != lounge {
		t.Errorf("boutons de lumière inattendus : %+v", state.Macros)
	}
	// Un appui l'éteint.
	if status := post(t, server, "/api/macros/trigger", `{"id":`+strconv.Itoa(toggle.ID)+`,"on":false}`); status != http.StatusNoContent {
		t.Fatalf("extinction : statut %d", status)
	}
	waitForState(t, stream, func(state State) bool { return !byLabel(state, "Bureau").On })
	if sent := lights.last(t, 1); sent.ref != desk || sent.on {
		t.Errorf("commande inattendue : %+v", sent)
	}
	// Une scène Hue allume le salon.
	if status := post(t, server, "/api/macros/trigger", `{"id":`+strconv.Itoa(byLabel(state, "Détente").ID)+`,"on":true}`); status != http.StatusNoContent {
		t.Fatalf("scène : statut %d", status)
	}
	deadline := time.Now().Add(5 * time.Second)
	for lit := false; !lit; {
		if time.Now().After(deadline) {
			t.Fatal("la scène n'a pas allumé le salon")
		}
		for _, target := range readLights(t, server).Targets {
			lit = lit || target.Ref == lounge && target.On
		}
	}
	// Le curseur règle la luminosité, dans les limites du pont.
	for body, wanted := range map[string]int{
		`{"ref":"` + lounge + `","brightness":55}`:     http.StatusNoContent,
		`{"ref":"` + lounge + `","brightness":0}`:      http.StatusBadRequest,
		`{"ref":"` + lounge + `","brightness":101}`:    http.StatusBadRequest,
		`{"ref":"` + lounge + `"}`:                     http.StatusBadRequest,
		`{"ref":"light/ailleurs","on":true}`:           http.StatusBadRequest,
		`{"ref":"` + lounge + `","color":"#ff0000"}`:   http.StatusBadRequest, // la tablette ne choisit pas de couleur
		`{"ref":"` + desk + `","on":true}`:             http.StatusNoContent,
		`{"ref":"` + desk + `","on":true,"extra":"x"}`: http.StatusBadRequest,
	} {
		if status := post(t, server, "/api/lights/set", body); status != wanted {
			t.Errorf("%s : statut %d, attendu %d", body, status, wanted)
		}
	}
	for _, target := range readLights(t, server).Targets {
		if target.Ref == lounge && target.Brightness != 55 {
			t.Errorf("luminosité du salon : %d", target.Brightness)
		}
	}
}

// Un bouton de lumière porte ses réglages : couleur ou blanc, luminosité, fondu ; d'autres
// donnent un cran, lancent un effet ou font clignoter.
func TestLightButtonsCarryTheirSettings(t *testing.T) {
	server, stream, lights := startLightsServer(t)
	pairDemoBridge(t, server)
	desk, office, ceiling := lightRefLight+demoID("11"), lightRefGroup+demoID("02"), lightRefLight+demoID("13")
	saved := []string{
		`{"label":"Rouge","kind":"light","light":"` + desk + `","lightMode":"on","level":30,"tint":"#ff0000","fade":2}`,
		`{"label":"Noir","kind":"light","light":"` + office + `","lightMode":"off","fade":4,"level":80,"tint":"#00ff00"}`,
		`{"label":"Chaud","kind":"light","light":"` + desk + `","warmth":454}`,
		`{"label":"Plus clair","kind":"dim","light":"` + office + `","shift":"brighter","level":10}`,
		`{"label":"Plus froid","kind":"dim","light":"` + desk + `","shift":"cooler","level":50}`,
		`{"label":"Bougie","kind":"effect","light":"` + desk + `","effect":"candle"}`,
		`{"label":"Alerte","kind":"flash","light":"` + office + `","last":5,"tint2":"#0000ff"}`,
		`{"label":"Coucou","kind":"flash","light":"` + desk + `","tint":"#ff0000"}`,
		`{"label":"Jeu animé","kind":"glow","glow":"` + demoID("22") + `","lively":true,"level":40,"fade":3}`,
		`{"label":"Blanc","kind":"fader","light":"` + desk + `","value":"warmth"}`,
	}
	for _, body := range saved {
		if status := post(t, server, "/api/macros/save", body); status != http.StatusNoContent {
			t.Fatalf("%s : statut %d", body, status)
		}
	}
	for _, body := range []string{
		`{"label":"Deux","kind":"light","light":"` + desk + `","tint":"#ff0000","warmth":300}`,
		`{"label":"Trop","kind":"light","light":"` + desk + `","level":101}`,
		`{"label":"Long","kind":"light","light":"` + desk + `","fade":601}`,
		`{"label":"Façon","kind":"light","light":"` + desk + `","lightMode":"blink"}`,
		`{"label":"Sens","kind":"dim","light":"` + desk + `","shift":"sideways","level":10}`,
		`{"label":"Nul","kind":"dim","light":"` + desk + `","shift":"darker"}`,
		`{"label":"Pièce","kind":"effect","light":"` + office + `","effect":"candle"}`,
		`{"label":"Disco","kind":"effect","light":"` + desk + `","effect":"disco"}`,
		`{"label":"Sans fin","kind":"flash","light":"` + desk + `","last":3600}`,
		`{"label":"Sombre","kind":"glow","glow":"` + demoID("22") + `","level":-5}`,
	} {
		if status := post(t, server, "/api/macros/save", body); status != http.StatusBadRequest {
			t.Errorf("%s : statut %d, 400 attendu", body, status)
		}
	}
	state := waitForState(t, stream, func(state State) bool { return len(state.Macros) == len(saved) })
	byLabel := func(state State, label string) MacroState {
		for _, macro := range state.Macros {
			if macro.Label == label {
				return macro
			}
		}
		t.Fatalf("bouton %q absent", label)
		return MacroState{}
	}
	press := func(label string, on bool) {
		t.Helper()
		body := `{"id":` + strconv.Itoa(byLabel(state, label).ID) + `,"on":` + strconv.FormatBool(on) + `}`
		if status := post(t, server, "/api/macros/trigger", body); status != http.StatusNoContent {
			t.Fatalf("%s : statut %d", label, status)
		}
	}
	// Ce que chaque bouton garde de sa saisie.
	if black := byLabel(state, "Noir"); black.Mode != macroPulse || black.Level != 0 || black.Tint != "" || black.Fade != 4 {
		t.Errorf("un bouton qui éteint ne garde ni luminosité ni couleur : %+v", black.Macro)
	}
	if red := byLabel(state, "Rouge"); red.Mode != macroPulse || red.On {
		t.Errorf("un bouton qui ne fait qu'allumer est une impulsion, jamais allumée : %+v", red)
	}
	if alert := byLabel(state, "Alerte"); alert.Tint != "#0000ff" || alert.Tint2 != "" {
		t.Errorf("une seule couleur de clignotement se range en premier : %+v", alert.Macro)
	}
	if hello := byLabel(state, "Coucou"); hello.Tint != "" {
		t.Errorf("un seul battement n'a pas de couleur : %+v", hello.Macro)
	}
	if byLabel(state, "Chaud").Mode != macroToggle || byLabel(state, "Bougie").Mode != macroToggle || byLabel(state, "Blanc").Value != valueWarmth {
		t.Errorf("modes inattendus : %+v", state.Macros)
	}

	sent := 0
	last := func() LightChange {
		t.Helper()
		sent++
		return lights.last(t, sent).change
	}
	press("Rouge", true)
	if change := last(); change.On == nil || !*change.On || change.Brightness == nil || *change.Brightness != 30 || change.Color != "#ff0000" || change.Fade != 2*time.Second {
		t.Errorf("allumer en rouge : %+v", change)
	}
	press("Noir", true)
	if change := last(); change.On == nil || *change.On || change.Brightness != nil || change.Color != "" || change.Fade != 4*time.Second {
		t.Errorf("éteindre en fondu : %+v", change)
	}
	press("Chaud", true)
	if change := last(); change.On == nil || !*change.On || change.Mirek != 454 {
		t.Errorf("allumer en blanc chaud : %+v", change)
	}
	press("Chaud", false)
	if change := last(); change.On == nil || *change.On || change.Mirek != 0 {
		t.Errorf("éteindre ne redonne pas le blanc : %+v", change)
	}
	press("Plus clair", true)
	if change := last(); change.Brighter != 10 || change.On != nil {
		t.Errorf("cran plus clair : %+v", change)
	}
	press("Plus froid", true)
	if change := last(); change.Warmer != -50 {
		t.Errorf("cran plus froid : %+v", change)
	}
	// Le bouton d'un effet s'allume tant que la lampe le joue.
	press("Bougie", true)
	if change := last(); change.Effect != "candle" || change.On == nil || !*change.On {
		t.Errorf("effet bougie : %+v", change)
	}
	waitForState(t, stream, func(state State) bool { return byLabel(state, "Bougie").On })
	press("Bougie", false)
	if change := last(); change.Effect != effectNone || change.On != nil {
		t.Errorf("arrêt de l'effet : %+v", change)
	}
	waitForState(t, stream, func(state State) bool { return !byLabel(state, "Bougie").On })
	press("Alerte", true)
	if change := last(); change.Flash == nil || change.Flash.Seconds != 5 || !slices.Equal(change.Flash.Colors, []string{"#0000ff"}) {
		t.Errorf("clignotement : %+v", change.Flash)
	}
	press("Coucou", true)
	if change := last(); change.Flash == nil || change.Flash.Seconds != 0 || len(change.Flash.Colors) != 0 {
		t.Errorf("battement : %+v", change.Flash)
	}
	press("Jeu animé", true)
	lights.demoLights.mu.Lock()
	recall := lights.demoLights.recall
	lights.demoLights.mu.Unlock()
	if recall != (SceneRecall{Lively: true, Brightness: 40, Fade: 3 * time.Second}) {
		t.Errorf("rappel de la scène animée : %+v", recall)
	}
	// Le curseur de blanc passe par la même route que celui de luminosité.
	for body, wanted := range map[string]int{
		`{"ref":"` + ceiling + `","mirek":250}`: http.StatusNoContent,
		`{"ref":"` + ceiling + `","mirek":90}`:  http.StatusBadRequest,
	} {
		if status := post(t, server, "/api/lights/set", body); status != wanted {
			t.Errorf("%s : statut %d, attendu %d", body, status, wanted)
		}
	}
	for _, target := range readLights(t, server).Targets {
		if target.Ref == ceiling && target.Mirek != 250 {
			t.Errorf("blanc du plafonnier : %d", target.Mirek)
		}
	}
}

func TestMicWitnessFollowsTheMute(t *testing.T) {
	server, stream, lights := startLightsServer(t)
	pairDemoBridge(t, server)
	lamp := lightRefLight + demoID("12")
	for body, wanted := range map[string]int{
		`{"strip":0,"light":"` + lamp + `","muted":"#ff0000","open":"#ff0000"}`: http.StatusBadRequest, // rien ne changerait
		`{"strip":99,"light":"` + lamp + `","muted":"#ff0000","open":""}`:       http.StatusBadRequest,
		`{"strip":0,"light":"` + lamp + `","muted":"rouge","open":""}`:          http.StatusBadRequest,
		`{"strip":0,"light":"lampe","muted":"#ff0000","open":""}`:               http.StatusBadRequest,
		`{"strip":0,"light":"` + lamp + `","muted":"#ff0000","open":"#00ff00"}`: http.StatusNoContent,
	} {
		if status := post(t, server, "/api/lights/indicator", body); status != wanted {
			t.Errorf("%s : statut %d, attendu %d", body, status, wanted)
		}
	}
	state := waitForState(t, stream, func(state State) bool { return state.MicLight.Light == lamp })
	if state.MicLight.Muted != "#ff0000" || state.MicLight.Open != "#00ff00" {
		t.Errorf("témoin inattendu : %+v", state.MicLight)
	}
	// Choisi micro ouvert : la lampe prend tout de suite la couleur « ouvert ».
	if sent := lights.last(t, 1); sent.ref != lamp || !sent.on || sent.color != "#00ff00" {
		t.Errorf("à l'installation du témoin : %+v", sent)
	}
	post(t, server, "/api/set", `{"target":"strip","index":0,"param":"mute","value":1}`)
	if sent := lights.last(t, 2); sent.ref != lamp || !sent.on || sent.color != "#ff0000" {
		t.Errorf("micro coupé : %+v", sent)
	}
	// Une autre voie ne concerne pas le témoin.
	post(t, server, "/api/set", `{"target":"strip","index":1,"param":"mute","value":1}`)
	post(t, server, "/api/set", `{"target":"strip","index":0,"param":"mute","value":0}`)
	if sent := lights.last(t, 3); sent.color != "#00ff00" {
		t.Errorf("micro rouvert : %+v", sent)
	}
	// Sans couleur pour « ouvert », la lampe s'éteint quand le micro est ouvert.
	post(t, server, "/api/lights/indicator", `{"strip":0,"light":"`+lamp+`","muted":"#ff0000","open":""}`)
	if sent := lights.last(t, 4); sent.on || sent.color != "" {
		t.Errorf("témoin éteint micro ouvert : %+v", sent)
	}
	// Retiré, le témoin ne commande plus rien.
	if status := post(t, server, "/api/lights/indicator", `{"strip":0,"light":"","muted":"","open":""}`); status != http.StatusNoContent {
		t.Fatalf("retrait du témoin : statut %d", status)
	}
	waitForState(t, stream, func(state State) bool { return state.MicLight.Light == "" })
	post(t, server, "/api/set", `{"target":"strip","index":0,"param":"mute","value":1}`)
	waitForState(t, stream, func(state State) bool { return state.Strips[0].Mute })
	time.Sleep(100 * time.Millisecond)
	lights.mu.Lock()
	defer lights.mu.Unlock()
	if len(lights.sets) != 4 {
		t.Errorf("le témoin retiré a encore commandé la lampe : %+v", lights.sets)
	}
}
