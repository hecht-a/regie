package main

import (
	"context"
	"crypto/tls"
	"encoding/json"
	"errors"
	"io"
	"math"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"sync"
	"testing"
	"time"
)

const (
	fakeBridgeHost = "192.168.1.50"
	fakeBridgeKey  = "cle-de-test-du-faux-pont"

	fakeLamp    = "11111111-1111-4111-8111-111111111111"
	fakeStrip   = "22222222-2222-4222-8222-222222222222"
	fakeGroup   = "33333333-3333-4333-8333-333333333333"
	fakeHome    = "44444444-4444-4444-8444-444444444444"
	fakeRoom    = "55555555-5555-4555-8555-555555555555"
	fakeScene   = "66666666-6666-4666-8666-666666666666"
	fakeZone    = "77777777-7777-4777-8777-777777777777"
	fakeZoneSet = "88888888-8888-4888-8888-888888888888"
)

// fakeBridge imite l'API locale d'un pont Hue : appairage par le bouton, lecture, commandes.
type fakeBridge struct {
	mu      sync.Mutex
	pressed bool              // le bouton du pont a été pressé
	reads   map[string]int    // lectures par ressource
	puts    map[string]string // dernier corps reçu par ressource
	refuse  int               // code à rendre à la place de la réponse, s'il n'est pas nul
}

var fakeResources = map[string]string{
	"light": `{"errors":[],"data":[
		{"id":"` + fakeStrip + `","metadata":{"name":"Ruban"},"on":{"on":false},"dimming":{"brightness":40.4},"color":{"xy":{"x":0.3,"y":0.3}},
			"color_temperature":{"mirek":300,"mirek_valid":true,"mirek_schema":{"mirek_minimum":153,"mirek_maximum":454}},
			"effects":{"status":"no_effect","status_values":["no_effect","candle","fire"],"effect_values":["no_effect","candle","fire"]},
			"effects_v2":{"action":{"effect_values":["no_effect","candle","fire","cosmos"]},"status":{"effect":"no_effect","effect_values":["no_effect","candle","fire","cosmos"]}}},
		{"id":"` + fakeLamp + `","metadata":{"name":"Lampe du bureau"},"on":{"on":true},"dimming":{"brightness":79.6},
			"effects":{"status":"candle","status_values":["no_effect","candle"],"effect_values":["no_effect","candle"]}}]}`,
	"grouped_light": `{"errors":[],"data":[
		{"id":"` + fakeGroup + `","owner":{"rid":"` + fakeRoom + `","rtype":"room"},"on":{"on":true},"dimming":{"brightness":60}},
		{"id":"` + fakeZoneSet + `","owner":{"rid":"` + fakeZone + `","rtype":"zone"},"on":{"on":false}},
		{"id":"` + fakeHome + `","owner":{"rid":"x","rtype":"bridge_home"},"on":{"on":true},"dimming":{"brightness":50}}]}`,
	"room":  `{"errors":[],"data":[{"id":"` + fakeRoom + `","metadata":{"name":"Bureau"},"services":[{"rid":"` + fakeGroup + `","rtype":"grouped_light"}]}]}`,
	"zone":  `{"errors":[],"data":[{"id":"` + fakeZone + `","metadata":{"name":"Étage"},"services":[{"rid":"` + fakeZoneSet + `","rtype":"grouped_light"}]}]}`,
	"scene": `{"errors":[],"data":[{"id":"` + fakeScene + `","metadata":{"name":"Jeu"},"group":{"rid":"` + fakeRoom + `","rtype":"room"}}]}`,
}

func (f *fakeBridge) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if r.URL.Path == "/api" && r.Method == http.MethodPost {
		var body map[string]string
		_ = json.NewDecoder(r.Body).Decode(&body)
		if body["devicetype"] != hueDeviceType {
			http.Error(w, "devicetype inattendu", http.StatusBadRequest)
			return
		}
		if !f.pressed {
			_, _ = io.WriteString(w, `[{"error":{"type":101,"address":"","description":"link button not pressed"}}]`)
			return
		}
		_, _ = io.WriteString(w, `[{"success":{"username":"`+fakeBridgeKey+`"}}]`)
		return
	}
	resource, found := strings.CutPrefix(r.URL.Path, "/clip/v2/resource/")
	if !found || r.Header.Get(hueKeyHeader) != fakeBridgeKey {
		w.WriteHeader(http.StatusForbidden)
		return
	}
	if f.refuse != 0 {
		w.WriteHeader(f.refuse)
		return
	}
	if r.Method == http.MethodPut {
		body, _ := io.ReadAll(r.Body)
		f.puts[resource] = string(body)
		_, _ = io.WriteString(w, `{"errors":[],"data":[]}`)
		return
	}
	f.reads[resource]++
	_, _ = io.WriteString(w, fakeResources[resource])
}

func (f *fakeBridge) press() {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.pressed = true
}

func (f *fakeBridge) put(resource string) string {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.puts[resource]
}

// startFakeBridge lance un faux pont et un client qui le prend pour le pont du réseau.
func startFakeBridge(t *testing.T, directory string) (*fakeBridge, *hueBridge, *httptest.Server) {
	t.Helper()
	fake := &fakeBridge{reads: map[string]int{}, puts: map[string]string{}}
	server := httptest.NewTLSServer(fake)
	t.Cleanup(server.Close)
	bridge := newHueBridge(directory)
	bridge.address = func(string) string { return server.URL }
	bridge.lightGap, bridge.groupGap = 0, 0
	return fake, bridge, server
}

func TestBridgeHostMustBeOnThePrivateNetwork(t *testing.T) {
	for host, wanted := range map[string]bool{
		"192.168.1.20": true, "10.0.0.5": true, "172.16.4.4": true, "169.254.10.10": true,
		"8.8.8.8": false, "127.0.0.1": false, "exemple.org": false, "192.168.1.20:8080": false, "": false, "fd00::1": false,
	} {
		if validBridgeHost(host) != wanted {
			t.Errorf("%q : accepté = %v, attendu %v", host, !wanted, wanted)
		}
	}
	_, bridge, _ := startFakeBridge(t, "")
	if err := bridge.Pair(context.Background(), "8.8.8.8"); !errors.Is(err, ErrInvalidCommand) {
		t.Errorf("une adresse d'Internet devrait être refusée sans rien envoyer : %v", err)
	}
}

func TestPairingWaitsForTheLinkButtonThenKeepsTheKeyPrivate(t *testing.T) {
	directory := t.TempDir()
	fake, bridge, _ := startFakeBridge(t, directory)
	ctx := context.Background()
	if err := bridge.Pair(ctx, fakeBridgeHost); !errors.Is(err, ErrInvalidCommand) || !strings.Contains(err.Error(), "bouton") {
		t.Fatalf("sans appui sur le bouton, le pont refuse et Régie doit le dire : %v", err)
	}
	if bridge.Paired() {
		t.Fatal("rien ne doit être retenu tant que le pont a refusé")
	}
	fake.press()
	if err := bridge.Pair(ctx, fakeBridgeHost); err != nil {
		t.Fatal(err)
	}
	if !bridge.Paired() || bridge.Host() != fakeBridgeHost {
		t.Errorf("pont non retenu : relié %v, adresse %q", bridge.Paired(), bridge.Host())
	}
	path := filepath.Join(directory, hueLinkFile)
	info, err := os.Stat(path)
	if err != nil {
		t.Fatal(err)
	}
	if info.Mode().Perm()&0o077 != 0 {
		t.Errorf("la clé du pont est lisible par d'autres : %v", info.Mode().Perm())
	}
	// Au prochain lancement, le pont est toujours relié.
	again := newHueBridge(directory)
	if !again.Paired() || again.Host() != fakeBridgeHost {
		t.Error("le lien devrait être relu au démarrage")
	}
	if err := bridge.Forget(); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(path); !errors.Is(err, os.ErrNotExist) || bridge.Paired() {
		t.Error("oublier le pont doit effacer sa clé")
	}
}

func TestHomeListsRoomsZonesLightsAndScenes(t *testing.T) {
	fake, bridge, _ := startFakeBridge(t, "")
	fake.press()
	ctx := context.Background()
	if err := bridge.Pair(ctx, fakeBridgeHost); err != nil {
		t.Fatal(err)
	}
	targets, scenes, err := bridge.Home(ctx)
	if err != nil {
		t.Fatal(err)
	}
	wanted := []LightTarget{
		{Ref: lightRefGroup + fakeHome, Name: "Toute la maison", Kind: lightKindHome, On: true, Dimmable: true, Brightness: 50, Color: true, White: true},
		{Ref: lightRefGroup + fakeGroup, Name: "Bureau", Kind: lightKindRoom, On: true, Dimmable: true, Brightness: 60, Color: true, White: true},
		{Ref: lightRefGroup + fakeZoneSet, Name: "Étage", Kind: lightKindZone, Color: true, White: true},
		// Une lampe dit ce qu'elle sait faire : ni blanc réglable ici, mais un effet, en cours.
		{Ref: lightRefLight + fakeLamp, Name: "Lampe du bureau", Kind: lightKindLight, On: true, Dimmable: true, Brightness: 80, Effects: []string{"candle"}, Effect: "candle"},
		{Ref: lightRefLight + fakeStrip, Name: "Ruban", Kind: lightKindLight, Dimmable: true, Brightness: 40, Color: true, White: true, Mirek: 300, Effects: []string{"candle", "fire", "cosmos"}},
	}
	if len(targets) != len(wanted) {
		t.Fatalf("%d lumières, %d attendues : %+v", len(targets), len(wanted), targets)
	}
	for i, target := range targets {
		if !reflect.DeepEqual(target, wanted[i]) {
			t.Errorf("lumière %d : %+v, attendu %+v", i, target, wanted[i])
		}
		if !lightRefPattern.MatchString(target.Ref) {
			t.Errorf("référence refusée par Régie elle-même : %q", target.Ref)
		}
	}
	if len(scenes) != 1 || scenes[0] != (LightScene{ID: fakeScene, Name: "Jeu", Group: "Bureau"}) {
		t.Errorf("scènes inattendues : %+v", scenes)
	}
	// Pièces, zones et scènes ne sont pas relues à chaque passage ; l'état des lampes, si.
	if _, _, err := bridge.Home(ctx); err != nil {
		t.Fatal(err)
	}
	fake.mu.Lock()
	defer fake.mu.Unlock()
	if fake.reads["room"] != 1 || fake.reads["scene"] != 1 || fake.reads["light"] != 2 || fake.reads["grouped_light"] != 2 {
		t.Errorf("lectures inattendues : %v", fake.reads)
	}
}

func TestCommandsUseTheBridgeVocabulary(t *testing.T) {
	fake, bridge, _ := startFakeBridge(t, "")
	fake.press()
	ctx := context.Background()
	if err := bridge.Pair(ctx, fakeBridgeHost); err != nil {
		t.Fatal(err)
	}
	on, brightness := true, 35
	if err := bridge.Set(ctx, lightRefLight+fakeLamp, LightChange{On: &on, Brightness: &brightness}); err != nil {
		t.Fatal(err)
	}
	if body := fake.put("light/" + fakeLamp); body != `{"dimming":{"brightness":35},"on":{"on":true}}` {
		t.Errorf("commande d'une lampe : %s", body)
	}
	off := false
	if err := bridge.Set(ctx, lightRefGroup+fakeGroup, LightChange{On: &off}); err != nil {
		t.Fatal(err)
	}
	if body := fake.put("grouped_light/" + fakeGroup); body != `{"on":{"on":false}}` {
		t.Errorf("commande d'un groupe : %s", body)
	}
	if err := bridge.Set(ctx, lightRefLight+fakeStrip, LightChange{On: &on, Color: "#ff0000"}); err != nil {
		t.Fatal(err)
	}
	var colored struct {
		Color struct {
			XY struct{ X, Y float64 } `json:"xy"`
		} `json:"color"`
	}
	if err := json.Unmarshal([]byte(fake.put("light/"+fakeStrip)), &colored); err != nil {
		t.Fatal(err)
	}
	if math.Abs(colored.Color.XY.X-0.64) > 0.005 || math.Abs(colored.Color.XY.Y-0.33) > 0.005 {
		t.Errorf("le rouge de l'écran devrait donner x≈0,64 y≈0,33 : %+v", colored.Color.XY)
	}
	if err := bridge.Recall(ctx, fakeScene, SceneRecall{}); err != nil {
		t.Fatal(err)
	}
	if body := fake.put("scene/" + fakeScene); body != `{"recall":{"action":"active"}}` {
		t.Errorf("rappel d'une scène : %s", body)
	}
}

// Blanc, fondu, crans, effets, clignotement, scène animée : chacun part avec les mots du pont.
func TestLightOptionsUseTheBridgeVocabulary(t *testing.T) {
	fake, bridge, _ := startFakeBridge(t, "")
	fake.press()
	ctx := context.Background()
	if err := bridge.Pair(ctx, fakeBridgeHost); err != nil {
		t.Fatal(err)
	}
	// Ce que sait chaque lampe se relève à la lecture de la maison.
	if _, _, err := bridge.Home(ctx); err != nil {
		t.Fatal(err)
	}
	strip, lamp, group := lightRefLight+fakeStrip, lightRefLight+fakeLamp, lightRefGroup+fakeGroup
	on := true
	for _, sent := range []struct {
		about  string
		ref    string
		change LightChange
		body   string
	}{
		{"un blanc plus chaud que ce que sait la lampe vise le plus proche", strip, LightChange{Mirek: 500, Fade: 2 * time.Second}, `{"color_temperature":{"mirek":454},"dynamics":{"duration":2000}}`},
		{"un groupe ne dit pas ses limites : le blanc part tel quel", group, LightChange{Mirek: 500}, `{"color_temperature":{"mirek":500}}`},
		{"un cran plus sombre", group, LightChange{Brighter: -10}, `{"dimming_delta":{"action":"down","brightness_delta":10}}`},
		{"un cran plus chaud", strip, LightChange{Warmer: 50}, `{"color_temperature_delta":{"action":"up","mirek_delta":50}}`},
		{"un cran plus froid", strip, LightChange{Warmer: -25}, `{"color_temperature_delta":{"action":"down","mirek_delta":25}}`},
		{"une lampe récente joue ses effets par effects_v2", strip, LightChange{On: &on, Effect: "cosmos"}, `{"effects_v2":{"action":{"effect":"cosmos"}},"on":{"on":true}}`},
		{"et les arrête par là aussi", strip, LightChange{Effect: effectNone}, `{"effects_v2":{"action":{"effect":"no_effect"}}}`},
		{"une lampe plus ancienne, par effects", lamp, LightChange{Effect: "candle"}, `{"effects":{"effect":"candle"}}`},
		{"un seul battement", lamp, LightChange{Flash: &LightFlash{}}, `{"alert":{"action":"breathe"}}`},
		{"un clignotement dans la couleur de la lampe", lamp, LightChange{Flash: &LightFlash{Seconds: 5}}, `{"signaling":{"duration":5000,"signal":"on_off"}}`},
	} {
		if err := bridge.Set(ctx, sent.ref, sent.change); err != nil {
			t.Fatalf("%s : %v", sent.about, err)
		}
		if body := fake.put(sent.ref); body != sent.body {
			t.Errorf("%s : %s, attendu %s", sent.about, body, sent.body)
		}
	}
	var signal struct {
		Signaling struct {
			Signal   string `json:"signal"`
			Duration int    `json:"duration"`
			Color    []struct {
				XY struct{ X, Y float64 } `json:"xy"`
			} `json:"color"`
		} `json:"signaling"`
	}
	for count, wanted := range map[int]string{1: "on_off_color", 2: "alternating"} {
		colors := []string{"#ff0000", "#0000ff"}[:count]
		if err := bridge.Set(ctx, group, LightChange{Flash: &LightFlash{Seconds: 10, Colors: colors}}); err != nil {
			t.Fatal(err)
		}
		if err := json.Unmarshal([]byte(fake.put(group)), &signal); err != nil {
			t.Fatal(err)
		}
		if signal.Signaling.Signal != wanted || signal.Signaling.Duration != 10000 || len(signal.Signaling.Color) != count || math.Abs(signal.Signaling.Color[0].XY.X-0.64) > 0.005 {
			t.Errorf("clignotement à %d couleur(s) : %+v", count, signal.Signaling)
		}
	}
	if err := bridge.Recall(ctx, fakeScene, SceneRecall{Lively: true, Brightness: 40, Fade: 3 * time.Second}); err != nil {
		t.Fatal(err)
	}
	if body := fake.put("scene/" + fakeScene); body != `{"recall":{"action":"dynamic_palette","dimming":{"brightness":40},"duration":3000}}` {
		t.Errorf("rappel d'une scène animée : %s", body)
	}
}

// Ce que le pont refuserait ne part pas.
func TestLightChangesAreCheckedBeforeTheyLeave(t *testing.T) {
	low, high := 0, 101
	for about, change := range map[string]LightChange{
		"rien":                         {},
		"luminosité nulle":             {Brightness: &low},
		"luminosité au-delà de 100":    {Brightness: &high},
		"couleur mal écrite":           {Color: "rouge"},
		"blanc trop froid":             {Mirek: 100},
		"blanc trop chaud":             {Mirek: 501},
		"couleur et blanc à la fois":   {Color: "#ff0000", Mirek: 300},
		"fondu de plus de dix minutes": {Mirek: 300, Fade: 11 * time.Minute},
		"cran trop grand":              {Brighter: 101},
		"effet inventé":                {Effect: "disco"},
		"clignotement trop long":       {Flash: &LightFlash{Seconds: 61}},
		"trois couleurs":               {Flash: &LightFlash{Seconds: 5, Colors: []string{"#ff0000", "#00ff00", "#0000ff"}}},
		"battement coloré":             {Flash: &LightFlash{Colors: []string{"#ff0000"}}},
	} {
		if change.check() == nil {
			t.Errorf("%s : devrait être refusé", about)
		}
	}
	level := 50
	for about, change := range map[string]LightChange{
		"luminosité et couleur": {Brightness: &level, Color: "#00ff88", Fade: maxLightFade},
		"blanc":                 {Mirek: maxMirek},
		"arrêt d'un effet":      {Effect: effectNone},
		"un battement":          {Flash: &LightFlash{}},
	} {
		if err := change.check(); err != nil {
			t.Errorf("%s : %v", about, err)
		}
	}
}

func TestBridgeRefusalsAreExplained(t *testing.T) {
	fake, bridge, _ := startFakeBridge(t, "")
	ctx := context.Background()
	if _, _, err := bridge.Home(ctx); !errors.Is(err, ErrInvalidCommand) {
		t.Errorf("sans pont relié : %v", err)
	}
	fake.press()
	if err := bridge.Pair(ctx, fakeBridgeHost); err != nil {
		t.Fatal(err)
	}
	for code, wanted := range map[int]error{http.StatusForbidden: errBridgeKey, http.StatusTooManyRequests: errBridgeBusy, http.StatusServiceUnavailable: errBridgeBusy} {
		fake.mu.Lock()
		fake.refuse = code
		fake.mu.Unlock()
		if _, _, err := bridge.Home(ctx); !errors.Is(err, wanted) {
			t.Errorf("code %d : %v, attendu %v", code, err, wanted)
		}
	}
}

// Une autre machine qui prendrait l'adresse du pont ne doit pas recevoir la clé d'application.
func TestAnotherMachineAtTheBridgeAddressIsRefused(t *testing.T) {
	fake, bridge, _ := startFakeBridge(t, "")
	fake.press()
	ctx := context.Background()
	if err := bridge.Pair(ctx, fakeBridgeHost); err != nil {
		t.Fatal(err)
	}
	identity, err := loadTLSIdentity(t.TempDir(), testHosts(), time.Now())
	if err != nil {
		t.Fatal(err)
	}
	received := false
	impostor := httptest.NewUnstartedServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		received = r.Header.Get(hueKeyHeader) != ""
		_, _ = io.WriteString(w, `{"errors":[],"data":[]}`)
	}))
	impostor.TLS = &tls.Config{Certificates: []tls.Certificate{identity.certificate}, MinVersion: tls.VersionTLS12}
	impostor.StartTLS()
	defer impostor.Close()
	bridge.address = func(string) string { return impostor.URL }
	if _, _, err := bridge.Home(ctx); !errors.Is(err, errBridgeChanged) {
		t.Errorf("un autre certificat devrait être refusé : %v", err)
	}
	if received {
		t.Error("la clé du pont est partie vers une autre machine")
	}
}

func TestCommandsAreSpacedAsTheBridgeAsks(t *testing.T) {
	fake, bridge, _ := startFakeBridge(t, "")
	fake.press()
	ctx := context.Background()
	if err := bridge.Pair(ctx, fakeBridgeHost); err != nil {
		t.Fatal(err)
	}
	bridge.groupGap = 120 * time.Millisecond
	on := true
	start := time.Now()
	for range 3 {
		if err := bridge.Set(ctx, lightRefGroup+fakeGroup, LightChange{On: &on}); err != nil {
			t.Fatal(err)
		}
	}
	if elapsed := time.Since(start); elapsed < 2*bridge.groupGap {
		t.Errorf("trois commandes de groupe en %v : elles devraient être espacées de %v", elapsed, bridge.groupGap)
	}
	// Une attente s'interrompt avec la demande qui l'a provoquée.
	bridge.groupGap = time.Minute
	short, cancel := context.WithTimeout(ctx, 50*time.Millisecond)
	defer cancel()
	if err := bridge.Set(short, lightRefGroup+fakeGroup, LightChange{On: &on}); !errors.Is(err, context.DeadlineExceeded) {
		t.Errorf("attente non interrompue : %v", err)
	}
}

func TestScreenColorsBecomeBridgeColors(t *testing.T) {
	for color, wanted := range map[string][2]float64{
		"#ff0000": {0.64, 0.33}, "#00ff00": {0.30, 0.60}, "#0000ff": {0.15, 0.06}, "#ffffff": {0.3127, 0.3290}, "#000000": {0.3127, 0.3290},
	} {
		x, y, err := xyFromHex(color)
		if err != nil || math.Abs(x-wanted[0]) > 0.005 || math.Abs(y-wanted[1]) > 0.005 {
			t.Errorf("%s : x=%v y=%v (%v), attendu %v", color, x, y, err, wanted)
		}
	}
	for _, color := range []string{"", "rouge", "#fff", "#gggggg"} {
		if _, _, err := xyFromHex(color); err == nil {
			t.Errorf("%q devrait être refusée", color)
		}
	}
}
