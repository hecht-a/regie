package main

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"
)

func listDevices(t *testing.T, server *httptest.Server, query string) (int, []Device) {
	t.Helper()
	response := request(t, http.MethodGet, server.URL+"/api/devices?"+query, "", "", true)
	defer response.Body.Close()
	var body struct {
		Devices []Device `json:"devices"`
	}
	if response.StatusCode == http.StatusOK {
		if err := json.NewDecoder(response.Body).Decode(&body); err != nil {
			t.Fatal(err)
		}
	}
	return response.StatusCode, body.Devices
}

func TestDevicesAreListedAndAssignedFromThePCsOwnList(t *testing.T) {
	server, stream := startHubServer(t, ConfigStore{}, nil)
	state := waitForStateAfterPing(t, server, stream)
	if state.Strips[0].Device != "Microphone (USB Audio)" || state.Strips[2].Device != "" || state.Strips[5].Device != "" || state.Buses[0].Device != "Casque (USB Audio)" {
		t.Errorf("périphériques lus : entrées %q %q %q, sortie %q", state.Strips[0].Device, state.Strips[2].Device, state.Strips[5].Device, state.Buses[0].Device)
	}

	// Rangés par pilote, WDM d'abord ; l'ASIO n'est proposé qu'à la première sortie.
	status, inputs := listDevices(t, server, "target=strip&index=2")
	if status != http.StatusOK || len(inputs) != 6 || inputs[0] != (Device{Driver: driverWDM, Name: "Microphone (USB Audio)"}) || inputs[5].Driver != driverKS {
		t.Errorf("périphériques d'entrée : statut %d, %v", status, inputs)
	}
	_, first := listDevices(t, server, "target=bus&index=0")
	_, second := listDevices(t, server, "target=bus&index=1")
	hasASIO := func(devices []Device) bool {
		return slices.ContainsFunc(devices, func(device Device) bool { return device.Driver == driverASIO })
	}
	if len(first) != 7 || !hasASIO(first) || len(second) != 6 || hasASIO(second) {
		t.Errorf("périphériques de sortie : A1 %v, A2 %v", first, second)
	}
	for _, query := range []string{"target=strip&index=5", "target=bus&index=5", "target=macro&index=0", "target=strip&index=x", "target=strip"} {
		if status, _ := listDevices(t, server, query); status != http.StatusBadRequest {
			t.Errorf("%s : statut %d ; attendu 400", query, status)
		}
	}

	if status := post(t, server, "/api/device", `{"target":"strip","index":2,"driver":"wdm","name":"Webcam HD"}`); status != http.StatusNoContent {
		t.Fatalf("branchement : statut %d", status)
	}
	waitForState(t, stream, func(state State) bool { return state.Strips[2].Device == "Webcam HD" })
	post(t, server, "/api/device", `{"target":"bus","index":0,"driver":"asio","name":"ASIO Carte son"}`)
	waitForState(t, stream, func(state State) bool { return state.Buses[0].Device == "ASIO Carte son" })

	// Seul un périphérique de la liste du PC, sous le pilote qui le propose, est accepté.
	for _, body := range []string{
		`{"target":"strip","index":2,"driver":"wdm","name":"Inconnu"}`,
		`{"target":"strip","index":2,"driver":"wdm","name":"Casque (USB Audio)"}`,
		`{"target":"strip","index":2,"driver":"ks","name":"Webcam HD"}`,
		`{"target":"strip","index":2,"driver":"name","name":"Webcam HD"}`,
		`{"target":"bus","index":1,"driver":"asio","name":"ASIO Carte son"}`,
		`{"target":"strip","index":5,"driver":"wdm","name":"Webcam HD"}`,
		`{"target":"macro","index":0,"driver":"wdm","name":"Webcam HD"}`,
	} {
		if status := post(t, server, "/api/device", body); status != http.StatusBadRequest {
			t.Errorf("%s : statut %d ; attendu 400", body, status)
		}
	}

	// Un nom vide débranche la voie.
	post(t, server, "/api/device", `{"target":"strip","index":2,"driver":"","name":""}`)
	waitForState(t, stream, func(state State) bool { return state.Strips[2].Device == "" })
}

func TestAppVolumeIsSentRememberedAndWrittenLater(t *testing.T) {
	store := ConfigStore{path: filepath.Join(t.TempDir(), "config.json")}
	remote, server, stream, stop := startMacroServer(t, store)
	saved := func() []AppVolume {
		config, err := store.Load()
		if err != nil {
			t.Fatal(err)
		}
		return config.AppVolumes
	}
	state := waitForStateAfterPing(t, server, stream)
	if !state.Strips[5].AppControl || state.Strips[0].AppControl || state.AppVolumes == nil || len(state.AppVolumes) != 0 {
		t.Errorf("volume par application : virtuelle %v, matérielle %v, liste %v", state.Strips[5].AppControl, state.Strips[0].AppControl, state.AppVolumes)
	}

	// Une application déclarée est écrite tout de suite ; son volume est arrondi au centième.
	if status := post(t, server, "/api/appvolume", `{"strip":5,"name":"  Spotify ","gain":0.456,"mute":false}`); status != http.StatusNoContent {
		t.Fatalf("déclaration : statut %d", status)
	}
	state = waitForState(t, stream, func(state State) bool { return len(state.AppVolumes) == 1 })
	if want := (AppVolume{Strip: 5, Name: "Spotify", Gain: 0.46}); state.AppVolumes[0] != want || !slices.Equal(saved(), []AppVolume{want}) {
		t.Errorf("application retenue : %+v, écrite : %+v", state.AppVolumes, saved())
	}

	// Un réglage de plus, sous une autre casse : même application, écrite un peu plus tard.
	post(t, server, "/api/appvolume", `{"strip":5,"name":"spotify","gain":0.2,"mute":true}`)
	waitForState(t, stream, func(state State) bool { return state.AppVolumes[0].Mute })
	if written := saved(); written[0].Gain != 0.46 {
		t.Errorf("un pas de curseur ne doit pas écrire le disque tout de suite : %+v", written)
	}
	time.Sleep(configSaveDelay + 300*time.Millisecond)
	if want := (AppVolume{Strip: 5, Name: "Spotify", Gain: 0.2, Mute: true}); !slices.Equal(saved(), []AppVolume{want}) {
		t.Errorf("réglage écrit après le délai : %+v ; attendu %+v", saved(), want)
	}

	// Le nom part dans un script : rien qui puisse en sortir n'est accepté.
	for _, body := range []string{
		`{"strip":5,"name":"","gain":1}`,
		`{"strip":5,"name":"Spo\"tify","gain":1}`,
		`{"strip":5,"name":"a\", 1);Strip[0].Mute=1;(\"","gain":1}`,
		`{"strip":5,"name":"a;b","gain":1}`,
		`{"strip":5,"name":"a,b","gain":1}`,
		`{"strip":5,"name":"a(b)","gain":1}`,
		`{"strip":5,"name":"deux\nlignes","gain":1}`,
		`{"strip":5,"name":"` + strings.Repeat("a", 33) + `","gain":1}`,
		`{"strip":0,"name":"Spotify","gain":1}`,
		`{"strip":8,"name":"Spotify","gain":1}`,
	} {
		if status := post(t, server, "/api/appvolume", body); status != http.StatusBadRequest {
			t.Errorf("%s : statut %d ; attendu 400", body, status)
		}
	}
	if status := post(t, server, "/api/appvolume", `{"strip":6,"name":"Jeu de rôle 2.0_x+","gain":7}`); status != http.StatusNoContent {
		t.Errorf("nom à espaces, accents et signes admis : statut %d", status)
	}
	waitForState(t, stream, func(state State) bool { return len(state.AppVolumes) == 2 && state.AppVolumes[1].Gain == 1 })

	// Oublier une application lui rend son plein volume.
	if status := post(t, server, "/api/appvolume/delete", `{"strip":5,"name":"SPOTIFY"}`); status != http.StatusNoContent {
		t.Errorf("suppression : statut %d", status)
	}
	waitForState(t, stream, func(state State) bool { return len(state.AppVolumes) == 1 })
	if status := post(t, server, "/api/appvolume/delete", `{"strip":5,"name":"Spotify"}`); status != http.StatusBadRequest {
		t.Errorf("application déjà oubliée : statut %d ; attendu 400", status)
	}

	stop()
	want := []string{
		"5:Spotify:Gain=0.46", "5:Spotify:Mute=0", "5:Spotify:Gain=0.20", "5:Spotify:Mute=1",
		"6:Jeu de rôle 2.0_x+:Gain=1.00", "6:Jeu de rôle 2.0_x+:Mute=0", "5:Spotify:Gain=1.00", "5:Spotify:Mute=0",
	}
	if !slices.Equal(remote.appLog, want) {
		t.Errorf("réglages reçus par Voicemeeter : %v ; attendu %v", remote.appLog, want)
	}
	if layouts[KindBanana].appStrip(3) == nil {
		t.Error("Banana ne règle pas le volume d'une application")
	}
}

type fixedMonitor SystemUsage

func (f fixedMonitor) Usage() (SystemUsage, bool) { return SystemUsage(f), true }

func TestSystemUsageIsBroadcastToTheInterfaces(t *testing.T) {
	_, stream := startHubServer(t, ConfigStore{}, func(hub *Hub) { hub.monitor = fixedMonitor{CPU: 37, Memory: 52} })
	if data := nextEvent(t, stream, "system"); data != `{"cpu":37,"memory":52}` {
		t.Errorf("mesure reçue : %s", data)
	}
}
