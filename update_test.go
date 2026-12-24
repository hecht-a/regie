package main

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

const testRepository = "quelquun/regie"

// fakeGitHub imite les deux services utilisés : l'API des publications et le
// téléchargement des fichiers d'une publication.
type fakeGitHub struct {
	tag      string
	binary   string
	checksum string // empreinte publiée ; vide : celle du binaire
	requests []string
}

func (g *fakeGitHub) serve(t *testing.T) *httptest.Server {
	t.Helper()
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		g.requests = append(g.requests, r.URL.Path)
		download := "/" + testRepository + "/releases/download/" + g.tag + "/" + updateAsset
		switch r.URL.Path {
		case "/repos/" + testRepository + "/releases/latest":
			fmt.Fprintf(w, `{"tag_name":%q,"name":"version de test"}`, g.tag)
		case download:
			fmt.Fprint(w, g.binary)
		case download + ".sha256":
			checksum := g.checksum
			if checksum == "" {
				sum := sha256.Sum256([]byte(g.binary))
				checksum = hex.EncodeToString(sum[:])
			}
			fmt.Fprintf(w, "%s  %s\n", checksum, updateAsset)
		default:
			http.NotFound(w, r)
		}
	}))
	t.Cleanup(server.Close)
	return server
}

// newTestUpdater prépare un faux exécutable installé et un Updater branché sur le faux GitHub.
func newTestUpdater(t *testing.T, github *fakeGitHub, current string) (*Updater, *int) {
	t.Helper()
	server := github.serve(t)
	executable := filepath.Join(t.TempDir(), updateAsset)
	if err := os.WriteFile(executable, []byte("ancienne version"), 0o755); err != nil {
		t.Fatal(err)
	}
	restarts := 0
	return &Updater{
		current: current, repository: testRepository, executable: executable,
		restart: func() error { restarts++; return nil },
		client:  server.Client(), apiURL: server.URL, downloadURL: server.URL,
	}, &restarts
}

func TestNewerVersion(t *testing.T) {
	cases := []struct {
		latest, current string
		want            bool
	}{
		{"v1.2.0", "v1.1.9", true},
		{"v1.10.0", "v1.9.0", true}, // comparaison numérique, pas alphabétique
		{"v2.0.0", "v1.9.9", true},
		{"v1.2.0", "v1.2.0", false},
		{"v1.1.0", "v1.2.0", false},
		{"v1.0.0", "dev", true},      // une version de développement est toujours remplacée
		{"v1.0.0", "a1b2c3d", true},  // idem pour un build repéré par son commit
		{"nightly", "v1.0.0", false}, // une publication sans numéro n'est jamais proposée
		{"v1.0.0-beta", "v0.9.0", false},
	}
	for _, test := range cases {
		if got := newerVersion(test.latest, test.current); got != test.want {
			t.Errorf("newerVersion(%q, %q) = %v ; attendu %v", test.latest, test.current, got, test.want)
		}
	}
}

func TestCheckReportsAnAvailableUpdateAndCachesTheAnswer(t *testing.T) {
	github := &fakeGitHub{tag: "v1.2.0"}
	updater, _ := newTestUpdater(t, github, "v1.1.0")
	ctx := context.Background()

	status, err := updater.Check(ctx, false)
	if err != nil || !status.Enabled || !status.Available || status.Latest != "v1.2.0" || status.Current != "v1.1.0" {
		t.Fatalf("état inattendu : %+v, %v", status, err)
	}
	if _, err := updater.Check(ctx, false); err != nil || len(github.requests) != 1 {
		t.Errorf("la seconde vérification doit venir du cache : %d appels, %v", len(github.requests), err)
	}
	if _, err := updater.Check(ctx, true); err != nil || len(github.requests) != 2 {
		t.Errorf("une vérification forcée doit rappeler GitHub : %d appels, %v", len(github.requests), err)
	}

	upToDate, _ := newTestUpdater(t, &fakeGitHub{tag: "v1.2.0"}, "v1.2.0")
	if status, err := upToDate.Check(ctx, false); err != nil || status.Available {
		t.Errorf("version déjà installée proposée à tort : %+v, %v", status, err)
	}
}

func TestCheckExplainsWhyUpdatesAreUnavailable(t *testing.T) {
	ctx := context.Background()
	restart := func() error { return nil }
	cases := map[string]*Updater{
		"mode démo":       {current: "v1.0.0", repository: testRepository, restart: restart, disabled: "le mode démo ne se met pas à jour"},
		"hors Windows":    {current: "v1.0.0", repository: testRepository},
		"build local":     {current: "dev", restart: restart},
		"dépôt mal formé": {current: "v1.0.0", repository: "pas un dépôt/../ailleurs", restart: restart},
	}
	for name, updater := range cases {
		status, err := updater.Check(ctx, false)
		if err != nil || status.Enabled || status.Reason == "" {
			t.Errorf("%s : %+v, %v ; attendu désactivé avec une raison", name, status, err)
		}
		if _, err := updater.Apply(ctx); err == nil {
			t.Errorf("%s : installation acceptée à tort", name)
		}
	}
}

func TestApplyReplacesTheExecutableAndRestarts(t *testing.T) {
	github := &fakeGitHub{tag: "v1.2.0", binary: "nouvelle version"}
	updater, restarts := newTestUpdater(t, github, "v1.1.0")

	installed, err := updater.Apply(context.Background())
	if err != nil || installed != "v1.2.0" {
		t.Fatalf("installation : %q, %v", installed, err)
	}
	if content, _ := os.ReadFile(updater.executable); string(content) != "nouvelle version" {
		t.Errorf("exécutable après mise à jour : %q", content)
	}
	if content, _ := os.ReadFile(updater.executable + ".old"); string(content) != "ancienne version" {
		t.Errorf("l'ancienne version doit être gardée de côté, trouvé %q", content)
	}
	if _, err := os.Stat(updater.executable + ".new"); !os.IsNotExist(err) {
		t.Error("le fichier téléchargé ne doit pas rester à côté de l'exécutable")
	}
	if *restarts != 1 {
		t.Errorf("%d relance(s) ; attendu 1", *restarts)
	}

	removePreviousExecutable(updater.executable)
	if _, err := os.Stat(updater.executable + ".old"); !os.IsNotExist(err) {
		t.Error("l'ancienne version doit être supprimée au lancement suivant")
	}
}

func TestApplyRefusesABadDownload(t *testing.T) {
	cases := map[string]*fakeGitHub{
		"empreinte différente": {tag: "v1.2.0", binary: "fichier altéré", checksum: strings.Repeat("0", 64)},
		"empreinte illisible":  {tag: "v1.2.0", binary: "nouvelle version", checksum: "pas une empreinte"},
	}
	for name, github := range cases {
		updater, restarts := newTestUpdater(t, github, "v1.1.0")
		if _, err := updater.Apply(context.Background()); err == nil {
			t.Errorf("%s : installation acceptée à tort", name)
		}
		if content, _ := os.ReadFile(updater.executable); string(content) != "ancienne version" {
			t.Errorf("%s : l'exécutable a été modifié : %q", name, content)
		}
		if *restarts != 0 {
			t.Errorf("%s : le programme a été relancé", name)
		}
	}
}

func TestApplyDoesNothingWhenAlreadyUpToDate(t *testing.T) {
	updater, restarts := newTestUpdater(t, &fakeGitHub{tag: "v1.2.0", binary: "nouvelle version"}, "v1.2.0")
	if _, err := updater.Apply(context.Background()); err != errUpToDate {
		t.Errorf("erreur %v ; attendu errUpToDate", err)
	}
	if *restarts != 0 {
		t.Error("aucune relance attendue")
	}
}

func TestUpdateEndpoints(t *testing.T) {
	github := &fakeGitHub{tag: "v1.2.0", binary: "nouvelle version"}
	updater, restarts := newTestUpdater(t, github, "v1.1.0")
	hub, err := NewHub(newDemoRemote(), ConfigStore{})
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	go hub.Run(ctx)
	server := httptest.NewServer((&Server{hub: hub, updater: updater, token: testToken, port: "8787", assets: os.DirFS("web/dist")}).Handler())
	t.Cleanup(func() {
		server.Close()
		cancel()
		<-hub.done
	})

	if response := request(t, http.MethodGet, server.URL+"/api/update", "", "", false); response.StatusCode != http.StatusUnauthorized {
		t.Errorf("état sans cookie : statut %d", response.StatusCode)
	}
	if response := request(t, http.MethodPost, server.URL+"/api/update/apply", "application/json", `{}`, false); response.StatusCode != http.StatusUnauthorized {
		t.Errorf("installation sans cookie : statut %d", response.StatusCode)
	}
	// La consultation garde la réponse de GitHub ; « Vérifier » lui repose la question.
	request(t, http.MethodGet, server.URL+"/api/update", "", "", true)
	request(t, http.MethodGet, server.URL+"/api/update", "", "", true)
	if len(github.requests) != 1 {
		t.Errorf("consultations : %d appel(s) à GitHub ; attendu 1", len(github.requests))
	}
	checked := request(t, http.MethodPost, server.URL+"/api/update/check", "application/json", `{}`, true)
	var status struct {
		Available bool   `json:"available"`
		Latest    string `json:"latest"`
	}
	if err := json.NewDecoder(checked.Body).Decode(&status); err != nil || !status.Available || status.Latest != "v1.2.0" {
		t.Errorf("vérification forcée : %+v (%v)", status, err)
	}
	if len(github.requests) != 2 {
		t.Errorf("vérification forcée : %d appel(s) à GitHub ; attendu 2", len(github.requests))
	}
	if status := post(t, server, "/api/update/apply", `{}`); status != http.StatusOK || *restarts != 1 {
		t.Errorf("installation : statut %d, %d relance(s)", status, *restarts)
	}
}

func TestUpdateIsDisabledWhenTheInstallFolderIsProtected(t *testing.T) {
	if os.Geteuid() == 0 {
		t.Skip("l'administrateur peut écrire partout : le cas ne se reproduit pas")
	}
	updater, restarts := newTestUpdater(t, &fakeGitHub{tag: "v1.2.0", binary: "nouvelle version"}, "v1.1.0")
	folder := filepath.Dir(updater.executable)
	if err := os.Chmod(folder, 0o555); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.Chmod(folder, 0o755) })

	status, err := updater.Check(context.Background(), false)
	if err != nil || status.Enabled || !strings.Contains(status.Reason, "dossier protégé") || !strings.Contains(status.Reason, folder) {
		t.Errorf("état inattendu : %+v, %v", status, err)
	}
	if _, err := updater.Apply(context.Background()); err == nil || *restarts != 0 {
		t.Errorf("installation tentée dans un dossier protégé : %v, %d relance(s)", err, *restarts)
	}
	if content, _ := os.ReadFile(updater.executable); string(content) != "ancienne version" {
		t.Errorf("l'exécutable a été modifié : %q", content)
	}
}
