package main

import (
	"encoding/json"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestTheStartupEntryIsComparedToTheRunningProgram(t *testing.T) {
	const running = `C:\Outils\regie.exe`
	cases := []struct {
		name  string
		entry autostartEntry
		want  AutostartState
	}{
		{"rien d'inscrit", autostartEntry{}, autostartOff},
		{"inscrit sur ce programme", autostartEntry{Command: autostartCommand(running)}, autostartOn},
		{"la casse du chemin ne compte pas", autostartEntry{Command: `"c:\outils\REGIE.EXE" --background`}, autostartOn},
		{"sans guillemets", autostartEntry{Command: running + " --background"}, autostartOn},
		{"désactivé dans Windows", autostartEntry{Command: autostartCommand(running), Disabled: true}, autostartDisabled},
		{"exécutable déplacé depuis", autostartEntry{Command: `"C:\Téléchargements\regie.exe" --background`}, autostartElsewhere},
		// Un fichier disparu ne démarrera pas, que Windows l'ait désactivé ou non : c'est d'abord cela qu'il faut dire.
		{"déplacé et désactivé", autostartEntry{Command: `"C:\Ailleurs\regie.exe" --background`, Disabled: true}, autostartElsewhere},
	}
	for _, test := range cases {
		if got := test.entry.state(running); got != test.want {
			t.Errorf("%s : %s, attendu %s", test.name, got, test.want)
		}
	}
}

func TestTheStartupSwitchIsReadAndSetFromTheInterface(t *testing.T) {
	_, server, _, stop := startMacroServer(t, ConfigStore{})
	defer stop()
	state := func() AutostartState {
		t.Helper()
		var answer struct {
			State AutostartState `json:"state"`
		}
		response := request(t, http.MethodGet, server.URL+"/api/autostart", "", "", true)
		defer response.Body.Close()
		if err := json.NewDecoder(response.Body).Decode(&answer); err != nil {
			t.Fatal(err)
		}
		return answer.State
	}
	// Hors Windows et hors démo, il n'y a rien à inscrire : l'interface le sait.
	if got := state(); got != autostartUnknown {
		t.Fatalf("état hors Windows : %s", got)
	}
	if status := post(t, server, "/api/autostart", `{"enabled":true}`); status != http.StatusInternalServerError {
		t.Errorf("activation hors Windows : code %d, attendu un refus", status)
	}
	// Une demande ne porte qu'un oui ou un non : ni fichier ni argument.
	if status := post(t, server, "/api/autostart", `{"enabled":true,"path":"C:\\autre.exe"}`); status != http.StatusBadRequest {
		t.Errorf("demande avec un chemin : code %d, attendu 400", status)
	}
}

func TestTheDemoStartupSwitchTurnsOnAndOff(t *testing.T) {
	autostart := &demoAutostart{}
	for _, enabled := range []bool{true, false} {
		if err := autostart.Set(enabled); err != nil {
			t.Fatal(err)
		}
		want := autostartOff
		if enabled {
			want = autostartOn
		}
		if got, _ := autostart.State(); got != want {
			t.Errorf("après Set(%t) : %s", enabled, got)
		}
	}
}

func TestTheDiagnosticSaysWhetherRegieStartsWithThePC(t *testing.T) {
	cases := []struct {
		state  AutostartState
		status string
		shown  bool
	}{
		{autostartOn, checkOK, true},
		{autostartOff, checkWarn, true},
		{autostartDisabled, checkFail, true},
		{autostartElsewhere, checkFail, true},
		{autostartUnknown, "", false},
	}
	for _, test := range cases {
		check, shown := diagnoseAutostart(fixedAutostart(test.state))
		if shown != test.shown || check.Status != test.status {
			t.Errorf("%s : %+v (montré : %t)", test.state, check, shown)
		}
	}
}

type fixedAutostart AutostartState

func (f fixedAutostart) State() (AutostartState, error) { return AutostartState(f), nil }
func (fixedAutostart) Set(bool) error                   { return nil }

func TestTheLogKeepsEarlierStartsUntilItGrowsTooLarge(t *testing.T) {
	path := filepath.Join(t.TempDir(), "server.log")
	write := func(text string) {
		t.Helper()
		file, err := openLog(path)
		if err != nil {
			t.Fatal(err)
		}
		defer file.Close()
		if _, err := file.WriteString(text); err != nil {
			t.Fatal(err)
		}
	}
	write("démarrage du PC\n")
	write("lancement à la main\n")
	content, _ := os.ReadFile(path)
	if string(content) != "démarrage du PC\nlancement à la main\n" {
		t.Errorf("la trace du premier démarrage est perdue : %q", content)
	}
	write(strings.Repeat("x", logSizeMax))
	write("après un journal trop gros\n")
	content, _ = os.ReadFile(path)
	if string(content) != "après un journal trop gros\n" {
		t.Errorf("un journal trop gros doit repartir de zéro : %d octets gardés", len(content))
	}
}

func TestARefusedPortIsToldApartFromACopyAlreadyRunning(t *testing.T) {
	server := startServer(t)
	_, port, _ := net.SplitHostPort(server.Listener.Addr().String())
	if !alreadyServing("", port) {
		t.Error("une copie à l'écoute sur ce port doit être reconnue")
	}
	server.Close()
	if alreadyServing("", port) {
		t.Error("plus rien n'écoute : ce n'est pas une copie déjà lancée")
	}
}
