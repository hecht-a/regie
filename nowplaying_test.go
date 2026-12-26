package main

import (
	"bytes"
	"context"
	"encoding/json"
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

// fakePlayer rend le morceau qu'on lui donne.
type fakePlayer struct {
	mu      sync.Mutex
	track   Track
	picture []byte
}

func (f *fakePlayer) Current() (Track, []byte, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.track, f.picture, nil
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
