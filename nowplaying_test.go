package main

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"image"
	"image/color"
	"image/png"
	"io"
	"io/fs"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"
)

// fakePlayer rend le morceau qu'on lui donne, et retient les commandes qu'il reçoit.
type fakePlayer struct {
	mu       sync.Mutex
	track    Track
	picture  []byte
	others   map[string]Track // morceau des autres lecteurs ouverts, par identifiant
	commands []string         // « lecteur:commande », dans l'ordre reçu
}

func (f *fakePlayer) Current(wanted string) (Track, []byte, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if other, open := f.others[wanted]; open {
		return other, nil, nil
	}
	return f.track, f.picture, nil
}

func (f *fakePlayer) Command(player, action string) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.commands = append(f.commands, player+":"+action)
	return nil
}

func (f *fakePlayer) Seek(player string, position time.Duration) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.commands = append(f.commands, fmt.Sprintf("%s:seek:%d", player, position.Milliseconds()))
	return nil
}

func (f *fakePlayer) received() []string {
	f.mu.Lock()
	defer f.mu.Unlock()
	return slices.Clone(f.commands)
}

func (f *fakePlayer) play(track Track, picture []byte) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.track, f.picture = track, picture
}

func testPNG(t *testing.T, side int, fill color.NRGBA) []byte {
	t.Helper()
	picture := image.NewNRGBA(image.Rect(0, 0, side, side))
	for i := 0; i < len(picture.Pix); i += 4 {
		picture.Pix[i], picture.Pix[i+1], picture.Pix[i+2], picture.Pix[i+3] = fill.R, fill.G, fill.B, fill.A
	}
	var encoded bytes.Buffer
	if err := png.Encode(&encoded, picture); err != nil {
		t.Fatal(err)
	}
	return encoded.Bytes()
}

// startPlayerServer lance un serveur dont le hub suit un faux lecteur, relu souvent.
func startPlayerServer(t *testing.T, store ConfigStore, player NowPlaying, keys MediaKeys) (*httptest.Server, *Hub) {
	t.Helper()
	hub, err := NewHub(newDemoRemote(), store)
	if err != nil {
		t.Fatal(err)
	}
	hub.player = player
	if keys != nil {
		hub.media = keys
	}
	ctx, cancel := context.WithCancel(context.Background())
	go hub.Run(ctx)
	go hub.FollowPlayer(ctx, player, 50*time.Millisecond)
	assets, _ := fs.Sub(embedded, "web/dist")
	server := httptest.NewServer((&Server{hub: hub, token: testToken, port: "8787", assets: assets}).Handler())
	t.Cleanup(func() {
		server.Close()
		cancel()
		<-hub.done
	})
	return server, hub
}

func nextTrack(t *testing.T, server *httptest.Server, satisfied func(Track) bool) Track {
	t.Helper()
	stream := openStream(t, server)
	for {
		var track Track
		if err := json.Unmarshal([]byte(nextEvent(t, stream, "playing")), &track); err != nil {
			t.Fatal(err)
		}
		if satisfied(track) {
			return track
		}
	}
}

func TestTheTrackPlayingOnThePCIsFollowed(t *testing.T) {
	player := &fakePlayer{}
	server, _ := startPlayerServer(t, ConfigStore{}, player, nil)
	// Une interface qui arrive reçoit tout de suite l'état du lecteur, même vide.
	if first := nextTrack(t, server, func(Track) bool { return true }); first.Found {
		t.Errorf("sans lecteur : %+v", first)
	}
	cover := testPNG(t, 8, color.NRGBA{R: 200, A: 255})
	player.play(Track{Found: true, Playing: true, Title: "Nuit blanche", Artist: "Les Démonstrateurs"}, cover)
	track := nextTrack(t, server, func(track Track) bool { return track.Found })
	if track.Title != "Nuit blanche" || track.Artist != "Les Démonstrateurs" || !track.Playing || track.Picture == "" {
		t.Errorf("morceau diffusé : %+v", track)
	}
	response := request(t, http.MethodGet, server.URL+"/api/nowplaying/picture?v="+track.Picture, "", "", true)
	served, _ := io.ReadAll(response.Body)
	response.Body.Close()
	if response.StatusCode != http.StatusOK || !bytes.Equal(served, cover) || response.Header.Get("Content-Type") != "image/png" {
		t.Errorf("vignette : statut %d, %d octets, type %q", response.StatusCode, len(served), response.Header.Get("Content-Type"))
	}

	// Pause, puis un autre morceau sans vignette : chaque changement est diffusé.
	player.play(Track{Found: true, Title: "Nuit blanche", Artist: "Les Démonstrateurs"}, cover)
	nextTrack(t, server, func(track Track) bool { return track.Found && !track.Playing })
	player.play(Track{Found: true, Playing: true, Title: "Le grand ruban"}, nil)
	if next := nextTrack(t, server, func(track Track) bool { return track.Title == "Le grand ruban" }); next.Picture != "" {
		t.Errorf("morceau sans vignette : %+v", next)
	}
	missing := request(t, http.MethodGet, server.URL+"/api/nowplaying/picture", "", "", true)
	missing.Body.Close()
	if missing.StatusCode != http.StatusNotFound {
		t.Errorf("vignette absente : statut %d ; attendu 404", missing.StatusCode)
	}
	// Un lecteur ne fait pas passer autre chose qu'une image par la vignette.
	player.play(Track{Found: true, Title: "Piège"}, []byte("<script>alert(1)</script>"))
	nextTrack(t, server, func(track Track) bool { return track.Title == "Piège" })
	trap := request(t, http.MethodGet, server.URL+"/api/nowplaying/picture", "", "", true)
	trap.Body.Close()
	if trap.StatusCode != http.StatusNotFound {
		t.Errorf("vignette qui n'est pas une image : statut %d ; attendu 404", trap.StatusCode)
	}
}

func TestLiveCellsAndFadersAreDeclaredFromClosedLists(t *testing.T) {
	keys := &demoMediaKeys{}
	server, _ := startPlayerServer(t, ConfigStore{}, &fakePlayer{}, keys)
	stream := openStream(t, server)
	waitForState(t, stream, func(State) bool { return true })
	for _, body := range []string{
		`{"label":"En cours","kind":"value","value":"playing","confirm":true,"longPress":2,"hidden":true}`,
		`{"label":"Micro","kind":"value","value":"level","channels":[{"target":"strip","index":0}]}`,
		`{"label":"PC","kind":"value","value":"system"}`,
		`{"label":"Casque","kind":"fader","channels":[{"target":"bus","index":0}]}`,
		`{"label":"Spotify","kind":"fader","sound":"spotify.exe","channels":[{"target":"strip","index":1}]}`,
	} {
		if status := post(t, server, "/api/macros/save", body); status != http.StatusNoContent {
			t.Fatalf("déclaration %s : statut %d", body, status)
		}
	}
	state := waitForState(t, stream, func(state State) bool { return len(state.Macros) == 5 })
	// Une case ne se confirme pas, ne se masque pas et n'a pas d'appui long.
	if playing := state.Macros[0]; playing.Value != valuePlaying || playing.Confirm || playing.Hidden || playing.LongPress != 0 || playing.Mode != macroPulse {
		t.Errorf("case du morceau en cours : %+v", playing)
	}
	if fader := state.Macros[4]; fader.Sound != "spotify.exe" || len(fader.Channels) != 0 {
		t.Errorf("curseur d'application : %+v", fader)
	}
	// Toucher le morceau en cours fait lecture ou pause ; les autres cases n'agissent pas.
	if status := post(t, server, "/api/macros/trigger", `{"id":1,"on":true}`); status != http.StatusNoContent {
		t.Errorf("morceau en cours touché : statut %d", status)
	}
	for _, id := range []string{"2", "3", "4", "5"} {
		if status := post(t, server, "/api/macros/trigger", `{"id":`+id+`,"on":true}`); status != http.StatusBadRequest {
			t.Errorf("case %s touchée : statut %d ; attendu 400", id, status)
		}
	}
	// Les commandes de la case passent par la même liste fermée de touches.
	if status := post(t, server, "/api/media", `{"key":"next"}`); status != http.StatusNoContent {
		t.Errorf("touche suivante : statut %d", status)
	}
	for _, body := range []string{`{"key":"volumeUp"}`, `{"key":""}`, `{"key":"176"}`} {
		if status := post(t, server, "/api/media", body); status != http.StatusBadRequest {
			t.Errorf("%s : statut %d ; attendu 400", body, status)
		}
	}
	keys.mu.Lock()
	pressed := slices.Clone(keys.pressed)
	keys.mu.Unlock()
	if !slices.Equal(pressed, []string{mediaPlayPause, mediaNext}) {
		t.Errorf("touches pressées : %v", pressed)
	}
	for _, body := range []string{
		`{"label":"x","kind":"value","value":"secret"}`,
		`{"label":"x","kind":"value","value":"level"}`,
		`{"label":"x","kind":"value","value":"level","channels":[{"target":"strip","index":0},{"target":"strip","index":1}]}`,
		`{"label":"x","kind":"fader"}`,
		`{"label":"x","kind":"fader","sound":"C:\\Windows\\spotify.exe"}`,
		`{"label":"x","kind":"fader","sound":"a/b.exe"}`,
		`{"label":"x","index":1,"mode":"pulse","longPress":4}`,
	} {
		if status := post(t, server, "/api/macros/save", body); status != http.StatusBadRequest {
			t.Errorf("%s : statut %d ; attendu 400", body, status)
		}
	}
}

func TestAStripTileShowsOneChannelAndATintedButtonIsAccepted(t *testing.T) {
	server, _ := startPlayerServer(t, ConfigStore{}, &fakePlayer{}, nil)
	stream := openStream(t, server)
	waitForState(t, stream, func(State) bool { return true })
	for _, body := range []string{
		`{"label":"Micro","kind":"strip","channels":[{"target":"strip","index":0}],"style":"tinted","shape":"pill","confirm":true,"longPress":2,"hidden":true}`,
		`{"label":"Casque","kind":"strip","channels":[{"target":"bus","index":0}]}`,
		`{"label":"Bureau","kind":"scene","scene":"Bureau","style":"tinted"}`,
	} {
		if status := post(t, server, "/api/macros/save", body); status != http.StatusNoContent {
			t.Fatalf("déclaration %s : statut %d", body, status)
		}
	}
	state := waitForState(t, stream, func(state State) bool { return len(state.Macros) == 3 })
	// Une tuile n'a pas l'allure d'un bouton : ni style, ni forme, ni confirmation, ni appui long.
	if tile := state.Macros[0]; len(tile.Channels) != 1 || tile.Style != "" || tile.Shape != "" || tile.Confirm || tile.Hidden || tile.LongPress != 0 || tile.On {
		t.Errorf("tuile de voie : %+v", tile)
	}
	if button := state.Macros[2]; button.Style != "tinted" {
		t.Errorf("bouton teinté : %+v", button)
	}
	if status := post(t, server, "/api/macros/trigger", `{"id":1,"on":true}`); status != http.StatusBadRequest {
		t.Errorf("tuile touchée : statut %d ; attendu 400", status)
	}
	for _, body := range []string{
		`{"label":"x","kind":"strip"}`,
		`{"label":"x","kind":"strip","channels":[{"target":"strip","index":0},{"target":"strip","index":1}]}`,
		`{"label":"x","kind":"strip","channels":[{"target":"strip","index":99}]}`,
		`{"label":"x","kind":"scene","scene":"Bureau","style":"glossy"}`,
	} {
		if status := post(t, server, "/api/macros/save", body); status != http.StatusBadRequest {
			t.Errorf("%s : statut %d ; attendu 400", body, status)
		}
	}
}

func TestLivingTilesAreDeclaredFromClosedLists(t *testing.T) {
	server, _ := startPlayerServer(t, ConfigStore{}, &fakePlayer{}, nil)
	stream := openStream(t, server)
	waitForState(t, stream, func(State) bool { return true })
	for _, body := range []string{
		`{"label":"Mixage","kind":"mixer","channels":[{"target":"strip","index":5},{"target":"strip","index":6},{"target":"bus","index":0}],"confirm":true,"longPress":2,"style":"outline"}`,
		`{"label":"Scène active","kind":"value","value":"scene","channels":[{"target":"strip","index":0}]}`,
		`{"label":"Micro","kind":"mute","channels":[{"target":"strip","index":0}],"display":"live"}`,
		`{"label":"Écoute","kind":"choice","channels":[{"target":"bus","index":0},{"target":"bus","index":1}],"confirm":true}`,
		`{"label":"Bureau","kind":"scene","scene":"Bureau","display":"live"}`,
	} {
		if status := post(t, server, "/api/macros/save", body); status != http.StatusNoContent {
			t.Fatalf("déclaration %s : statut %d", body, status)
		}
	}
	state := waitForState(t, stream, func(state State) bool { return len(state.Macros) == 5 })
	if choice := state.Macros[3]; len(choice.Channels) != 2 || choice.Mode != macroPulse || choice.Confirm || choice.On {
		t.Errorf("sélecteur : %+v", choice)
	}
	// Seule une coupure de voies s'affiche « en direct ».
	if scene := state.Macros[4]; scene.Display != "" {
		t.Errorf("bouton de scène : affichage %q ; attendu celui d'origine", scene.Display)
	}
	// Une tuile de mixage garde ses voies dans l'ordre, et n'a rien d'un bouton.
	if mixer := state.Macros[0]; len(mixer.Channels) != 3 || mixer.Channels[2].Target != "bus" || mixer.Mode != macroPulse || mixer.Style != "" || mixer.Confirm || mixer.LongPress != 0 || mixer.On {
		t.Errorf("tuile de mixage : %+v", mixer)
	}
	if scene := state.Macros[1]; scene.Value != valueScene || scene.Channels != nil {
		t.Errorf("case de la scène active : %+v", scene)
	}
	if mic := state.Macros[2]; mic.Display != "live" || mic.Mode != macroToggle {
		t.Errorf("bouton en direct : %+v", mic)
	}
	for id, reason := range map[int]string{1: "tuile de mixage", 2: "case de la scène active", 4: "sélecteur"} {
		if status := post(t, server, "/api/macros/trigger", fmt.Sprintf(`{"id":%d,"on":true}`, id)); status != http.StatusBadRequest {
			t.Errorf("%s touchée : statut %d ; attendu 400", reason, status)
		}
	}
	for body, reason := range map[string]string{
		`{"label":"x","kind":"mixer"}`:                                          "mixage sans voie",
		`{"label":"x","kind":"choice","channels":[{"target":"bus","index":0}]}`: "sélecteur à une seule voie",
		`{"label":"x","kind":"choice","channels":[{"target":"bus","index":0},{"target":"bus","index":1},{"target":"bus","index":2},{"target":"bus","index":3},{"target":"bus","index":4}]}`:                                                                    "sélecteur à cinq voies",
		`{"label":"x","kind":"mixer","channels":[{"target":"strip","index":0},{"target":"strip","index":0}]}`:                                                                                                                                                  "voie citée deux fois",
		`{"label":"x","kind":"mixer","channels":[{"target":"strip","index":0},{"target":"strip","index":1},{"target":"strip","index":2},{"target":"strip","index":3},{"target":"strip","index":4},{"target":"strip","index":5},{"target":"strip","index":6}]}`: "trop de voies",
		`{"label":"x","kind":"mute","channels":[{"target":"strip","index":0}],"display":"vivant"}`:                                                                                                                                                             "affichage inconnu",
	} {
		if status := post(t, server, "/api/macros/save", body); status != http.StatusBadRequest {
			t.Errorf("%s : statut %d ; attendu 400", reason, status)
		}
	}
}

func TestButtonImagesAreCheckedStoredAndCleanedUp(t *testing.T) {
	store := ConfigStore{path: filepath.Join(t.TempDir(), "config.json")}
	server, hub := startPlayerServer(t, store, &fakePlayer{}, nil)
	stream := openStream(t, server)
	waitForState(t, stream, func(State) bool { return true })
	upload := func(contentType string, body []byte) (int, string) {
		response := request(t, http.MethodPost, server.URL+"/api/macros/image", contentType, string(body), true)
		defer response.Body.Close()
		var answer struct {
			ID string `json:"id"`
		}
		_ = json.NewDecoder(response.Body).Decode(&answer)
		return response.StatusCode, answer.ID
	}
	logo := testPNG(t, 64, color.NRGBA{G: 180, A: 255})
	status, id := upload("image/png", logo)
	if status != http.StatusOK || !imageIDPattern.MatchString(id) {
		t.Fatalf("envoi d'une image : statut %d, empreinte %q", status, id)
	}
	stored := filepath.Join(filepath.Dir(store.path), imageDirName, id+".png")
	if _, err := os.Stat(stored); err != nil {
		t.Errorf("l'image doit être rangée dans le dossier des données : %v", err)
	}
	served := request(t, http.MethodGet, server.URL+"/api/macros/image?id="+id, "", "", true)
	picture, _ := io.ReadAll(served.Body)
	served.Body.Close()
	if _, err := png.Decode(bytes.NewReader(picture)); served.StatusCode != http.StatusOK || err != nil || !strings.Contains(served.Header.Get("Cache-Control"), "immutable") {
		t.Errorf("image servie : statut %d, %v, cache %q", served.StatusCode, err, served.Header.Get("Cache-Control"))
	}

	if status := post(t, server, "/api/macros/save", `{"label":"Logo","index":1,"mode":"pulse","image":"`+id+`"}`); status != http.StatusNoContent {
		t.Fatalf("bouton à image : statut %d", status)
	}
	state := waitForState(t, stream, func(state State) bool { return len(state.Macros) == 1 })
	if state.Macros[0].Image != id {
		t.Errorf("image du bouton : %q", state.Macros[0].Image)
	}

	for name, attempt := range map[string]struct {
		contentType string
		body        []byte
		status      int
	}{
		"pas une image": {"image/png", []byte("<svg onload=alert(1)>"), http.StatusBadRequest},
		"mauvais type":  {"application/json", logo, http.StatusUnsupportedMediaType},
		"formulaire":    {"multipart/form-data", logo, http.StatusUnsupportedMediaType},
		"trop grande":   {"image/png", testPNG(t, maxImageSide+1, color.NRGBA{A: 255}), http.StatusBadRequest},
		"trop lourde":   {"image/png", append(slices.Clone(logo), make([]byte, maxImageBytes)...), http.StatusBadRequest},
		"vide":          {"image/png", nil, http.StatusBadRequest},
	} {
		if status, _ := upload(attempt.contentType, attempt.body); status != attempt.status {
			t.Errorf("%s : statut %d ; attendu %d", name, status, attempt.status)
		}
	}
	for _, body := range []string{
		`{"label":"x","index":2,"mode":"pulse","image":"0123456789abcdef"}`,
		`{"label":"x","index":2,"mode":"pulse","image":"../../config"}`,
	} {
		if status := post(t, server, "/api/macros/save", body); status != http.StatusBadRequest {
			t.Errorf("%s : statut %d ; attendu 400", body, status)
		}
	}
	for _, query := range []string{"id=0123456789abcdef", "id=..%2Fconfig", "id="} {
		missing := request(t, http.MethodGet, server.URL+"/api/macros/image?"+query, "", "", true)
		missing.Body.Close()
		if missing.StatusCode != http.StatusNotFound {
			t.Errorf("image %s : statut %d ; attendu 404", query, missing.StatusCode)
		}
	}

	// Une image tout juste envoyée survit à l'enregistrement d'un autre bouton : le sien
	// est peut-être encore ouvert dans l'éditeur.
	_, pending := upload("image/png", testPNG(t, 32, color.NRGBA{B: 200, A: 255}))
	post(t, server, "/api/macros/save", `{"label":"Autre","index":3,"mode":"pulse"}`)
	waitForState(t, stream, func(state State) bool { return len(state.Macros) == 2 })
	if status := post(t, server, "/api/macros/save", `{"label":"Plus tard","index":4,"mode":"pulse","image":"`+pending+`"}`); status != http.StatusNoContent {
		t.Errorf("image envoyée avant un autre enregistrement : statut %d", status)
	}
	waitForState(t, stream, func(state State) bool { return len(state.Macros) == 3 })

	// Le bouton supprimé, son image n'a plus de raison d'être une fois le délai passé.
	hub.images.mu.Lock()
	hub.images.now = func() time.Time { return time.Now().Add(2 * imageGrace) }
	hub.images.mu.Unlock()
	post(t, server, "/api/macros/delete", `{"id":1}`)
	waitForState(t, stream, func(state State) bool { return len(state.Macros) == 2 })
	if _, err := os.Stat(stored); !os.IsNotExist(err) {
		t.Errorf("l'image d'un bouton supprimé doit disparaître du disque : %v", err)
	}
	if _, kept := hub.images.Get(pending); !kept {
		t.Error("l'image d'un bouton qui existe encore doit rester")
	}
}

func TestAMediaKeyMakesTheTrackReadAgainAtOnce(t *testing.T) {
	player := &fakePlayer{}
	hub, err := NewHub(newDemoRemote(), ConfigStore{})
	if err != nil {
		t.Fatal(err)
	}
	hub.player, hub.media = player, &demoMediaKeys{}
	ctx, cancel := context.WithCancel(context.Background())
	go hub.Run(ctx)
	// Le passage ordinaire est trop lointain pour ce test : seule la touche fait relire.
	go hub.FollowPlayer(ctx, player, time.Hour)
	assets, _ := fs.Sub(embedded, "web/dist")
	server := httptest.NewServer((&Server{hub: hub, token: testToken, port: "8787", assets: assets}).Handler())
	t.Cleanup(func() {
		server.Close()
		cancel()
		<-hub.done
	})
	stream := openStream(t, server)
	waitForState(t, stream, func(State) bool { return true })

	player.play(Track{Found: true, Playing: true, Title: "Suivant"}, nil)
	if status := post(t, server, "/api/media", `{"key":"next"}`); status != http.StatusNoContent {
		t.Fatalf("touche suivante : statut %d", status)
	}
	for {
		var track Track
		if err := json.Unmarshal([]byte(nextEvent(t, stream, "playing")), &track); err != nil {
			t.Fatal(err)
		}
		if track.Title == "Suivant" {
			return
		}
	}
}

func TestThePositionOfATrackFollowsWhatItsPlayerAnnounced(t *testing.T) {
	announced := time.Date(2026, 12, 26, 15, 0, 0, 0, time.UTC)
	cases := []struct {
		name                 string
		start, end, position time.Duration
		updated              time.Time
		since                time.Duration // temps écoulé depuis l'annonce
		playing              bool
		wantPosition         int64
		wantDuration         int64
	}{
		{"en pause, la position annoncée ne bouge pas", 0, 200 * time.Second, 42 * time.Second, announced, time.Minute, false, 42_000, 200_000},
		{"en lecture, le temps écoulé depuis l'annonce s'ajoute", 0, 200 * time.Second, 42 * time.Second, announced, 10 * time.Second, true, 52_000, 200_000},
		{"la position se compte depuis le début annoncé", 3 * time.Second, 203 * time.Second, 45 * time.Second, announced, 0, true, 42_000, 200_000},
		{"elle ne dépasse pas la fin du morceau", 0, 200 * time.Second, 190 * time.Second, announced, time.Minute, true, 200_000, 200_000},
		{"sans heure d'annonce, la position est prise telle quelle", 0, 200 * time.Second, 42 * time.Second, time.Time{}, time.Hour, true, 42_000, 200_000},
		{"sans durée annoncée, pas de position", 0, 0, 42 * time.Second, announced, time.Second, true, 0, 0},
	}
	for _, c := range cases {
		position, duration := playbackPosition(c.start, c.end, c.position, c.updated, announced.Add(c.since), c.playing)
		if position != c.wantPosition || duration != c.wantDuration {
			t.Errorf("%s : %d ms sur %d ; attendu %d sur %d", c.name, position, duration, c.wantPosition, c.wantDuration)
		}
	}
}

func TestATrackIsNotBroadcastAgainWhileItOnlyAdvances(t *testing.T) {
	shown := Track{Found: true, Playing: true, Title: "Nuit blanche", Position: 10_000, Duration: 200_000, Player: "a", Players: []Player{{ID: "a", Name: "Musique", Playing: true}}}
	advanced := shown
	advanced.Position = 15_200
	if !sameTrack(shown, advanced, 5*time.Second) {
		t.Error("cinq secondes plus tard et cinq secondes plus loin : c'est le même morceau, rien à rediffuser")
	}
	if sameTrack(shown, advanced, time.Second) {
		t.Error("un saut dans le morceau doit être rediffusé")
	}
	paused := shown
	paused.Playing = false
	if sameTrack(shown, paused, 0) {
		t.Error("la mise en pause doit être rediffusée")
	}
	// En pause, la position n'avance pas : la retrouver telle quelle n'est pas un changement.
	if !sameTrack(paused, paused, time.Minute) {
		t.Error("en pause, le temps qui passe ne change rien")
	}
	another := shown
	another.Players = []Player{{ID: "a", Name: "Musique", Playing: true}, {ID: "b", Name: "Navigateur"}}
	if sameTrack(shown, another, 0) {
		t.Error("un lecteur de plus doit être rediffusé")
	}
}

func TestAPlayerIsNamedFromItsApplicationWhenWindowsHasNoName(t *testing.T) {
	for source, want := range map[string]string{
		"Spotify.exe":                      "Spotify",
		"Chrome":                           "Chrome",
		`C:\Program Files\Lecteur\VLC.EXE`: "VLC",
		"308046B0AF4A39CB":                 "Lecteur",
		"Editeur.Application_abc123!App":   "Lecteur",
		"":                                 "Lecteur",
	} {
		if got := playerLabel(source); got != want {
			t.Errorf("playerLabel(%q) = %q ; attendu %q", source, got, want)
		}
	}
	if playerID("Spotify.exe") == playerID("Chrome") || playerID("Chrome") != playerID("Chrome") || strings.Contains(playerID("Chrome"), "Chrome") {
		t.Error("l'identifiant d'un lecteur doit être stable, propre à son application, et ne pas la nommer")
	}
}

func TestThePlayerShownCanBeChosenAndIsTheOneCommanded(t *testing.T) {
	players := []Player{{ID: "music", Name: "Musique", Playing: true}, {ID: "video", Name: "Navigateur"}}
	player := &fakePlayer{
		track:  Track{Found: true, Playing: true, Title: "Chanson", Player: "music", Players: players},
		others: map[string]Track{"video": {Found: true, Title: "Vidéo", Position: 5_000, Duration: 60_000, Player: "video", Players: players}},
	}
	keys := &demoMediaKeys{}
	server, hub := startPlayerServer(t, ConfigStore{}, player, keys)
	// D'origine, c'est le lecteur que Windows met en avant, et la liste de tous.
	if first := nextTrack(t, server, func(track Track) bool { return track.Found }); first.Title != "Chanson" || first.Player != "music" || !slices.Equal(first.Players, players) {
		t.Fatalf("lecteur montré d'origine : %+v", first)
	}
	// La tablette ne désigne qu'un lecteur que le serveur a lui-même annoncé.
	if status := post(t, server, "/api/media/player", `{"player":"inconnu"}`); status != http.StatusBadRequest {
		t.Errorf("lecteur inconnu : statut %d ; attendu 400", status)
	}
	if status := post(t, server, "/api/media/player", `{"player":"video"}`); status != http.StatusNoContent {
		t.Fatalf("choix du lecteur : statut %d", status)
	}
	if chosen := nextTrack(t, server, func(track Track) bool { return track.Player == "video" }); chosen.Title != "Vidéo" || chosen.Position != 5_000 || chosen.Duration != 60_000 {
		t.Errorf("morceau du lecteur choisi : %+v", chosen)
	}
	// Les commandes de la case vont à ce lecteur, et à lui seul : pas de touche du clavier.
	if status := post(t, server, "/api/media", `{"key":"playPause"}`); status != http.StatusNoContent {
		t.Fatalf("commande au lecteur : statut %d", status)
	}
	if status := post(t, server, "/api/media", `{"key":"volume"}`); status != http.StatusBadRequest {
		t.Errorf("commande hors liste : statut %d ; attendu 400", status)
	}
	keys.mu.Lock()
	pressed := slices.Clone(keys.pressed)
	keys.mu.Unlock()
	if received := player.received(); !slices.Equal(received, []string{"video:playPause"}) || len(pressed) != 0 {
		t.Errorf("commandes reçues : %v, touches pressées : %v ; attendu la seule commande au lecteur choisi", received, pressed)
	}
	// Le lecteur choisi se ferme : Windows reprend la main, et le choix est oublié.
	player.mu.Lock()
	player.others = nil
	player.track.Players = players[:1]
	player.mu.Unlock()
	if back := nextTrack(t, server, func(track Track) bool { return track.Player == "music" }); back.Title != "Chanson" || len(back.Players) != 1 {
		t.Errorf("après la fermeture du lecteur choisi : %+v", back)
	}
	var wanted string
	if err := hub.do(context.Background(), func() error { wanted = hub.wantedPlayer; return nil }); err != nil || wanted != "" {
		t.Errorf("choix retenu après la fermeture : %q (%v) ; attendu aucun", wanted, err)
	}
}

func TestAnInterfaceThatArrivesGetsThePositionOfNow(t *testing.T) {
	player := &fakePlayer{track: Track{Found: true, Playing: true, Title: "Chanson", Position: 1_000, Duration: 60_000, Player: "music"}}
	server, _ := startPlayerServer(t, ConfigStore{}, player, nil)
	nextTrack(t, server, func(track Track) bool { return track.Found })
	// Le lecteur n'annonce rien de neuf : rien n'est rediffusé, mais le morceau avance.
	const wait = 400 * time.Millisecond
	time.Sleep(wait)
	if late := nextTrack(t, server, func(track Track) bool { return track.Found }); late.Position < 1_000+wait.Milliseconds()-100 || late.Position > 5_000 {
		t.Errorf("position donnée à l'interface qui arrive : %d ms ; attendu autour de %d", late.Position, 1_000+wait.Milliseconds())
	}
}

func TestTheShownPlayerIsMovedWithinItsTrackOnly(t *testing.T) {
	player := &fakePlayer{}
	server, _ := startPlayerServer(t, ConfigStore{}, player, nil)
	player.play(Track{Found: true, Playing: true, Title: "Nuit blanche", Duration: 200_000, Player: "musique"}, nil)
	nextTrack(t, server, func(track Track) bool { return track.Found })
	// Un lecteur qui ne l'annonce pas ne se laisse pas placer ailleurs.
	if status := post(t, server, "/api/media/seek", `{"position":60000}`); status != http.StatusBadRequest {
		t.Errorf("lecteur qui ne se place pas : statut %d ; attendu 400", status)
	}
	player.play(Track{Found: true, Playing: true, Title: "Nuit blanche", Duration: 200_000, Seekable: true, Player: "musique"}, nil)
	if track := nextTrack(t, server, func(track Track) bool { return track.Seekable }); track.Duration != 200_000 {
		t.Errorf("morceau diffusé : %+v", track)
	}
	if status := post(t, server, "/api/media/seek", `{"position":60000}`); status != http.StatusNoContent {
		t.Fatalf("avance : statut %d", status)
	}
	for _, body := range []string{`{"position":-1}`, `{"position":200001}`, `{"position":"60000"}`, `{"position":1000,"player":"autre"}`} {
		if status := post(t, server, "/api/media/seek", body); status != http.StatusBadRequest {
			t.Errorf("%s : statut %d ; attendu 400", body, status)
		}
	}
	if received := player.received(); !slices.Equal(received, []string{"musique:seek:60000"}) {
		t.Errorf("demandes reçues par le lecteur : %v", received)
	}
}

func TestTheDemoPlayerMovesWhereAskedUnlessItIsFixed(t *testing.T) {
	player := newDemoPlayer()
	shown, _, _ := player.Current("")
	if !shown.Seekable {
		t.Fatalf("le lecteur de musique de la démo se laisse placer : %+v", shown)
	}
	if err := player.Seek(shown.Player, 90*time.Second); err != nil {
		t.Fatal(err)
	}
	if moved, _, _ := player.Current(""); moved.Position < 90_000 || moved.Position > 91_000 {
		t.Errorf("position après l'avance : %d ms", moved.Position)
	}
	browser, _, _ := player.Current(playerID("demo:navigateur"))
	if browser.Seekable || player.Seek(browser.Player, time.Second) == nil {
		t.Errorf("le navigateur de la démo ne se laisse pas placer : %+v", browser)
	}
}
