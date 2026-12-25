package main

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"slices"
	"testing"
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

type fixedMonitor SystemUsage

func (f fixedMonitor) Usage() (SystemUsage, bool) { return SystemUsage(f), true }

func TestSystemUsageIsBroadcastToTheInterfaces(t *testing.T) {
	_, stream := startHubServer(t, ConfigStore{}, func(hub *Hub) { hub.monitor = fixedMonitor{CPU: 37, Memory: 52} })
	if data := nextEvent(t, stream, "system"); data != `{"cpu":37,"memory":52}` {
		t.Errorf("mesure reçue : %s", data)
	}
}
