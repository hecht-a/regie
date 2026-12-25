package main

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"
)

func readEQCells(t *testing.T, server *httptest.Server, query string) (int, []EQCell) {
	t.Helper()
	response := request(t, http.MethodGet, server.URL+"/api/eq?"+query, "", "", true)
	defer response.Body.Close()
	var body struct {
		Cells []EQCell `json:"cells"`
	}
	if response.StatusCode == http.StatusOK {
		if err := json.NewDecoder(response.Body).Decode(&body); err != nil {
			t.Fatal(err)
		}
	}
	return response.StatusCode, body.Cells
}

func TestEqualizerBandsAreReadAndWrittenOnEveryChannel(t *testing.T) {
	remote, server, _, stop := startMacroServer(t, ConfigStore{})
	status, cells := readEQCells(t, server, "target=strip&index=1")
	if status != http.StatusOK || len(cells) != eqCells {
		t.Fatalf("bandes de la guitare : statut %d, %v", status, cells)
	}
	if first := cells[0]; !first.On || first.Type != 0 || first.Freq != 60 || first.Q != 3 {
		t.Errorf("première bande inattendue : %+v", first)
	}

	// Une bande hors limites est ramenée dans les bornes de Voicemeeter.
	if status := post(t, server, "/api/eq", `{"target":"strip","index":1,"cell":2,"on":true,"type":9,"f":30000,"gain":-40,"q":0.2}`); status != http.StatusNoContent {
		t.Fatalf("réglage : statut %d", status)
	}
	post(t, server, "/api/eq", `{"target":"bus","index":0,"cell":5,"on":false,"type":6,"f":8123.4,"gain":4.26,"q":1.5}`)
	_, cells = readEQCells(t, server, "target=strip&index=1")
	if want := (EQCell{On: true, Type: 6, Freq: 20000, Gain: -12, Q: 1}); cells[2] != want {
		t.Errorf("bande bornée : %+v ; attendu %+v", cells[2], want)
	}
	_, cells = readEQCells(t, server, "target=bus&index=0")
	if want := (EQCell{On: false, Type: 6, Freq: 8123, Gain: 4.3, Q: 1.5}); cells[5] != want {
		t.Errorf("bande de la sortie : %+v ; attendu %+v", cells[5], want)
	}

	for _, query := range []string{"target=strip&index=5", "target=strip&index=9", "target=macro&index=0", "target=strip&index=x"} {
		if status, _ := readEQCells(t, server, query); status != http.StatusBadRequest {
			t.Errorf("%s : statut %d ; attendu 400", query, status)
		}
	}
	for _, body := range []string{
		`{"target":"strip","index":5,"cell":0,"on":true,"type":0,"f":1000,"gain":0,"q":3}`,
		`{"target":"strip","index":1,"cell":6,"on":true,"type":0,"f":1000,"gain":0,"q":3}`,
		`{"target":"strip","index":1,"cell":-1,"on":true,"type":0,"f":1000,"gain":0,"q":3}`,
		`{"target":"macro","index":1,"cell":0,"on":true,"type":0,"f":1000,"gain":0,"q":3}`,
	} {
		if status := post(t, server, "/api/eq", body); status != http.StatusBadRequest {
			t.Errorf("%s : statut %d ; attendu 400", body, status)
		}
	}

	// Voicemeeter règle une bande canal par canal : les deux d'une entrée, les huit d'une sortie.
	stop()
	for channel := range eqStripChannels {
		if gain := remote.values[fmt.Sprintf("Strip[1].EQ.channel[%d].cell[2].gain", channel)]; gain != -12 {
			t.Errorf("canal %d de l'entrée : gain %v ; attendu -12", channel, gain)
		}
	}
	for channel := range eqBusChannels {
		if kind := remote.values[fmt.Sprintf("Bus[0].EQ.channel[%d].cell[5].type", channel)]; kind != 6 {
			t.Errorf("canal %d de la sortie : type %v ; attendu 6", channel, kind)
		}
	}
	if untouched := remote.values["Strip[0].EQ.channel[0].cell[2].gain"]; untouched != 0 {
		t.Errorf("l'égaliseur du micro ne devait pas bouger : %v", untouched)
	}
}
