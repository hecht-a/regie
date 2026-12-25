package main

import (
	"bytes"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"testing"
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
