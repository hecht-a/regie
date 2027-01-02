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
}

func (r *recordingLights) Set(ctx context.Context, ref string, change LightChange) error {
	recorded := recordedSet{ref: ref, color: change.Color}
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
