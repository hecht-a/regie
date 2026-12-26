package main

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"slices"
	"testing"
	"time"
)

func listAppSounds(t *testing.T, server *httptest.Server) []AppSound {
	t.Helper()
	response := request(t, http.MethodGet, server.URL+"/api/appvolumes", "", "", true)
	defer response.Body.Close()
	var body struct {
		Apps []AppSound `json:"apps"`
	}
	if response.StatusCode != http.StatusOK {
		t.Fatalf("liste des applications : statut %d", response.StatusCode)
	}
	if err := json.NewDecoder(response.Body).Decode(&body); err != nil {
		t.Fatal(err)
	}
	return body.Apps
}

func TestApplicationsOfTheMixerAreListedAndSet(t *testing.T) {
	server, _ := startHubServer(t, ConfigStore{}, func(hub *Hub) { hub.appMixer = newDemoAppMixer() })
	apps := listAppSounds(t, server)
	if len(apps) != 4 || apps[0].Name != "Discord" || apps[3].ID != "spotify.exe" || apps[3].Volume != 0.6 || !apps[3].Active || apps[3].Peak <= 0 || apps[2].Peak != 0 {
		t.Fatalf("applications détectées : %+v", apps)
	}

	// Le volume est borné et arrondi au centième ; la coupure se règle avec lui.
	if status := post(t, server, "/api/appvolume", `{"id":"spotify.exe","volume":0.333,"mute":true}`); status != http.StatusNoContent {
		t.Fatalf("réglage : statut %d", status)
	}
	post(t, server, "/api/appvolume", `{"id":"discord.exe","volume":7,"mute":false}`)
	post(t, server, "/api/appvolume", `{"id":"jeu.exe","volume":-2,"mute":false}`)
	apps = listAppSounds(t, server)
	if apps[3].Volume != 0.33 || !apps[3].Mute || apps[0].Volume != 1 || apps[1].Volume != 0 || apps[2].Volume != 1 {
		t.Errorf("applications après réglage : %+v", apps)
	}

	// Seule une application de la liste du PC se règle : ni chemin, ni nom libre.
	for _, body := range []string{
		`{"id":"absente.exe","volume":0.5}`,
		`{"id":"","volume":0.5}`,
		`{"id":"C:\\Windows\\System32\\spotify.exe","volume":0.5}`,
		`{"id":"Spotify","volume":0.5}`,
	} {
		if status := post(t, server, "/api/appvolume", body); status != http.StatusBadRequest {
			t.Errorf("%s : statut %d ; attendu 400", body, status)
		}
	}

	icon := request(t, http.MethodGet, server.URL+"/api/appvolumes/icon?id=spotify.exe", "", "", true)
	defer icon.Body.Close()
	picture, _ := io.ReadAll(icon.Body)
	if icon.StatusCode != http.StatusOK || !bytes.HasPrefix(picture, []byte("\x89PNG")) {
		t.Errorf("icône : statut %d, %d octets", icon.StatusCode, len(picture))
	}
	missing := request(t, http.MethodGet, server.URL+"/api/appvolumes/icon?id=absente.exe", "", "", true)
	missing.Body.Close()
	if missing.StatusCode != http.StatusNotFound {
		t.Errorf("icône d'une application absente : statut %d ; attendu 404", missing.StatusCode)
	}
}

func TestWithoutAMixerTheListSaysSo(t *testing.T) {
	server, _ := startHubServer(t, ConfigStore{}, nil)
	response := request(t, http.MethodGet, server.URL+"/api/appvolumes", "", "", true)
	response.Body.Close()
	if response.StatusCode != http.StatusInternalServerError {
		t.Errorf("sans mélangeur : statut %d ; attendu 500", response.StatusCode)
	}
	if level, err := appVolumeLevel(0.456); err != nil || level != 0.46 {
		t.Errorf("volume arrondi : %v, %v", level, err)
	}
}

func TestOnlyAnAppThatJustArrivedGetsItsRememberedVolumeBack(t *testing.T) {
	remembered := map[string]float64{"spotify.exe": 0.6, "jeu.exe": 0.8, "discord.exe": 0.5}
	apps := []AppSound{
		{ID: "spotify.exe", Volume: 1, Mute: true}, // vient d'arriver, à plein volume
		{ID: "jeu.exe", Volume: 0.8},               // vient d'arriver, déjà au bon volume
		{ID: "discord.exe", Volume: 1},             // déjà là : son volume a été changé ailleurs, on n'y touche pas
		{ID: "navigateur.exe", Volume: 1},          // rien de retenu pour elle
	}
	back := appsToRestore(map[string]bool{"discord.exe": true}, apps, remembered)
	if len(back) != 1 || back[0].ID != "spotify.exe" || back[0].Volume != 0.6 || !back[0].Mute {
		t.Errorf("applications à remettre : %+v", back)
	}
	// Une liste enregistrée abîmée ne garde que des volumes valides.
	if kept := keptAppVolumes(map[string]float64{"spotify.exe": 0.456, "": 0.5, "fort.exe": 7}); len(kept) != 2 || kept["spotify.exe"] != 0.46 || kept["fort.exe"] != 1 {
		t.Errorf("volumes gardés : %v", kept)
	}
}

func TestAVolumeChosenHereIsRememberedAndGivenBackWhenTheAppReturns(t *testing.T) {
	store := ConfigStore{path: filepath.Join(t.TempDir(), "config.json")}
	mixer := newDemoAppMixer()
	var hub *Hub
	server, _ := startHubServer(t, store, func(started *Hub) { hub, started.appMixer = started, mixer })
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	go hub.FollowAppSounds(ctx, mixer, 10*time.Millisecond)

	if status := post(t, server, "/api/appvolume", `{"id":"spotify.exe","volume":0.4,"mute":false}`); status != http.StatusNoContent {
		t.Fatalf("réglage : statut %d", status)
	}
	// Une application absente du mélangeur n'est ni réglée ni retenue.
	post(t, server, "/api/appvolume", `{"id":"absente.exe","volume":0.5}`)
	volumeOf := func(id string) float64 {
		apps := listAppSounds(t, server)
		position := slices.IndexFunc(apps, func(app AppSound) bool { return app.ID == id })
		if position < 0 {
			return -1
		}
		return apps[position].Volume
	}
	wait := func(what string, reached func() bool) {
		t.Helper()
		for deadline := time.Now().Add(2 * time.Second); !reached(); time.Sleep(5 * time.Millisecond) {
			if time.Now().After(deadline) {
				t.Fatalf("jamais atteint : %s", what)
			}
		}
	}
	wait("le volume retenu est écrit sur le disque", func() bool {
		saved, err := store.Load()
		return err == nil && len(saved.AppVolumes) == 1 && saved.AppVolumes["spotify.exe"] == 0.4
	})

	// Changé ailleurs pendant qu'elle est là : Régie ne le défait pas.
	mixer.Set("spotify.exe", 0.9, false)
	time.Sleep(60 * time.Millisecond)
	if volume := volumeOf("spotify.exe"); volume != 0.9 {
		t.Errorf("volume changé ailleurs : %v ; attendu 0,9", volume)
	}
	// Elle se ferme, puis revient à plein volume : elle retrouve le sien.
	spotify := mixer.leave("spotify.exe")
	wait("l'application a quitté la liste", func() bool { return volumeOf("spotify.exe") < 0 })
	time.Sleep(40 * time.Millisecond)
	spotify.Volume = 1
	mixer.join(spotify)
	wait("le volume retenu est remis", func() bool { return volumeOf("spotify.exe") == 0.4 })
}
