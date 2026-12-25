package main

import (
	"context"
	"encoding/json"
	"io"
	"io/fs"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
)

func runDiagnostic(t *testing.T, server *httptest.Server) []Check {
	t.Helper()
	response := request(t, http.MethodPost, server.URL+"/api/diagnostic", "application/json", "{}", true)
	defer response.Body.Close()
	if response.StatusCode != http.StatusOK {
		t.Fatalf("diagnostic : statut %d", response.StatusCode)
	}
	var body struct {
		Checks []Check `json:"checks"`
	}
	if err := json.NewDecoder(response.Body).Decode(&body); err != nil {
		t.Fatal(err)
	}
	return body.Checks
}

func findCheck(t *testing.T, checks []Check, name string) Check {
	t.Helper()
	position := slices.IndexFunc(checks, func(check Check) bool { return check.Name == name })
	if position < 0 {
		t.Fatalf("essai absent du diagnostic : %q", name)
	}
	return checks[position]
}

func TestDiagnosticTriesEveryFunctionWithoutChangingTheMix(t *testing.T) {
	remote, server, stream, stop := startMacroServer(t, ConfigStore{})
	before := waitForStateAfterPing(t, server, stream)
	checks := runDiagnostic(t, server)
	for _, name := range []string{
		"Connexion", "Fonctions de la bibliothèque", "Traitements des voies", "Niveau par lien", "Effets partagés", "Périphériques audio", "Bandes de l'égaliseur",
		"Niveau d'une voie", "Coupure d'une voie", "Lien d'une entrée vers une sortie", "Niveau d'un lien", "Compresseur", "Pavé de couleur de voix",
		"Position dans l'espace", "Bande d'égaliseur", "Nom d'une voie",
	} {
		if check := findCheck(t, checks, name); check.Status != checkOK {
			t.Errorf("%s : %s (%s) ; attendu réussi sur le simulateur", name, check.Status, check.Detail)
		}
	}
	if connection := findCheck(t, checks, "Connexion"); connection.Detail != "Voicemeeter Potato" || connection.Group != groupVoicemeeter {
		t.Errorf("connexion mal décrite : %+v", connection)
	}
	// Sans mesure ni mélangeur (hors Windows), le diagnostic le dit au lieu d'échouer en bloc.
	if usage := findCheck(t, checks, "Charge du processeur et mémoire"); usage.Status != checkWarn {
		t.Errorf("charge du PC sans mesure : %+v", usage)
	}
	if mixer := findCheck(t, checks, "Mélangeur de volume de Windows"); mixer.Status != checkFail {
		t.Errorf("mélangeur absent : %+v", mixer)
	}

	// Les réglages ont été réécrits tels quels : l'état du mixeur est le même.
	post(t, server, "/api/set", `{"target":"strip","index":7,"param":"gain","value":-34}`)
	after := waitForState(t, stream, func(state State) bool { return state.Strips[7].Gain == -34 })
	if first, same := before.Strips[0], after.Strips[0]; first.Gain != same.Gain || first.Mute != same.Mute || first.Label != same.Label ||
		!slices.Equal(first.Routes, same.Routes) || first.Controls["comp"] != same.Controls["comp"] {
		t.Errorf("le diagnostic a changé la première entrée : %+v puis %+v", first, same)
	}
	stop()
	if right := remote.values["Strip[0].EQ.channel[1].cell[0].gain"]; right != 0 {
		t.Errorf("le canal droit de l'égaliseur ne devait pas être réécrit : %v", right)
	}
}

func TestDiagnosticReportsWhatThisVoicemeeterRefuses(t *testing.T) {
	remote := newDemoRemote()
	// Ce Voicemeeter-là ne connaît ni la couleur de voix ni les bandes de l'égaliseur.
	delete(remote.values, "Strip[0].Color_x")
	for param := range remote.values {
		if strings.Contains(param, ".EQ.channel[") {
			delete(remote.values, param)
		}
	}
	hub, err := NewHub(remote, ConfigStore{})
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	go hub.Run(ctx)
	defer func() {
		cancel()
		<-hub.done
	}()
	messages, unsubscribe := hub.Subscribe()
	defer unsubscribe()
	for hub.do(ctx, func() error { return nil }) == nil && !hubConnected(ctx, hub) {
		<-messages
	}
	checks, err := hub.Diagnose(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if controls := findCheck(t, checks, "Traitements des voies"); controls.Status != checkWarn || !strings.Contains(controls.Detail, "strip.colorX") {
		t.Errorf("traitement refusé mal signalé : %+v", controls)
	}
	if bands := findCheck(t, checks, "Bandes de l'égaliseur"); bands.Status != checkWarn {
		t.Errorf("bandes illisibles mal signalées : %+v", bands)
	}
	if band := findCheck(t, checks, "Bande d'égaliseur"); band.Status != checkFail {
		t.Errorf("réécriture d'une bande absente : %+v", band)
	}
	if slices.ContainsFunc(checks, func(check Check) bool { return check.Name == "Pavé de couleur de voix" }) {
		t.Error("un traitement écarté n'a pas à être réécrit")
	}
}

func TestLogIsServedWithoutTheAccessCode(t *testing.T) {
	path := filepath.Join(t.TempDir(), "server.log")
	lines := make([]string, 0, logTailLines+50)
	for range logTailLines + 49 {
		lines = append(lines, "ligne ancienne")
	}
	lines = append(lines, "lien : http://localhost:8787/?k=SECRET123abc fin")
	if err := os.WriteFile(path, []byte(strings.Join(lines, "\n")+"\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	hub, err := NewHub(newDemoRemote(), ConfigStore{})
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	go hub.Run(ctx)
	assets, _ := fs.Sub(embedded, "web/dist")
	serve := func(logPath string) *httptest.Server {
		return httptest.NewServer((&Server{hub: hub, token: testToken, port: "8787", assets: assets, logPath: logPath}).Handler())
	}
	server, silent := serve(path), serve("")
	defer func() {
		server.Close()
		silent.Close()
		cancel()
		<-hub.done
	}()

	response := request(t, http.MethodGet, server.URL+"/api/log", "", "", true)
	text, _ := io.ReadAll(response.Body)
	response.Body.Close()
	if response.StatusCode != http.StatusOK || strings.Contains(string(text), "SECRET123abc") || !strings.HasSuffix(string(text), "?k=… fin") {
		t.Errorf("journal : statut %d, fin %q", response.StatusCode, string(text)[max(0, len(text)-60):])
	}
	if count := strings.Count(string(text), "\n") + 1; count != logTailLines {
		t.Errorf("%d lignes servies ; attendu les %d dernières", count, logTailLines)
	}
	for _, refused := range []*http.Response{
		request(t, http.MethodGet, server.URL+"/api/log", "", "", false),
		request(t, http.MethodGet, silent.URL+"/api/log", "", "", true),
	} {
		refused.Body.Close()
		if refused.StatusCode == http.StatusOK {
			t.Errorf("journal servi sans code d'accès, ou sans journal : statut %d", refused.StatusCode)
		}
	}
}
