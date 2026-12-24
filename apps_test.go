package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"image/png"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
)

// writeShortcuts crée des fichiers vides dans un faux menu Démarrer.
func writeShortcuts(t *testing.T, root string, names ...string) {
	t.Helper()
	for _, name := range names {
		path := filepath.Join(root, filepath.FromSlash(name))
		if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, nil, 0o644); err != nil {
			t.Fatal(err)
		}
	}
}

func testStartMenu(t *testing.T) []startMenuRoot {
	t.Helper()
	user, common := t.TempDir(), t.TempDir()
	writeShortcuts(t, user, "Discord.lnk", "Jeux/Echecs.url", "Outils/Uninstall Truc.lnk", "Outils/Désinstaller Machin.lnk", "notes.txt")
	writeShortcuts(t, common, "discord.lnk", "Audio/OBS Studio.lnk", "Audio/Lisez-moi.html")
	return []startMenuRoot{{scope: "user", path: user}, {scope: "common", path: common}, {scope: "absent", path: filepath.Join(user, "nulle-part")}}
}

func TestStartMenuShortcutsAreListedOnceSortedAndFiltered(t *testing.T) {
	var ids []string
	for _, shortcut := range listShortcuts(testStartMenu(t)) {
		ids = append(ids, shortcut.ID+" = "+shortcut.Name)
	}
	want := []string{"user:Discord.lnk = Discord", "user:Jeux/Echecs.url = Echecs", "common:Audio/OBS Studio.lnk = OBS Studio"}
	if !slices.Equal(ids, want) {
		t.Errorf("raccourcis : %q ; attendu %q", ids, want)
	}
}

func TestLauncherOnlyOpensShortcutsItFound(t *testing.T) {
	roots := testStartMenu(t)
	var opened []string
	extractions := 0
	launcher := &startMenuLauncher{
		roots: roots,
		open:  func(path string) error { opened = append(opened, path); return nil },
		icon:  func(string) ([]byte, error) { extractions++; return []byte("png"), nil },
	}

	if err := launcher.Launch("user:Jeux/Echecs.url"); err != nil {
		t.Fatal(err)
	}
	if want := filepath.Join(roots[0].path, "Jeux", "Echecs.url"); !slices.Equal(opened, []string{want}) {
		t.Errorf("ouvert : %q ; attendu %q", opened, want)
	}
	// Ni fichier hors du menu Démarrer, ni fichier qui n'est pas un raccourci, ni chemin libre.
	for _, id := range []string{"", "user:notes.txt", "user:../secret.lnk", "user:Outils/Uninstall Truc.lnk", `C:\Windows\System32\cmd.exe`, "common:Discord.lnk"} {
		if err := launcher.Launch(id); !errors.Is(err, ErrUnknownApp) {
			t.Errorf("Launch(%q) : %v ; attendu un refus", id, err)
		}
		if _, err := launcher.Icon(id); !errors.Is(err, ErrUnknownApp) {
			t.Errorf("Icon(%q) : %v ; attendu un refus", id, err)
		}
	}
	if len(opened) != 1 {
		t.Errorf("un identifiant refusé a ouvert quelque chose : %q", opened)
	}

	for range 2 {
		if icon, err := launcher.Icon("user:Discord.lnk"); err != nil || string(icon) != "png" {
			t.Fatalf("icône : %q, %v", icon, err)
		}
	}
	if extractions != 1 {
		t.Errorf("icône extraite %d fois ; attendu une seule, puis le cache", extractions)
	}
}

func TestAppButtonOpensAnApplicationOfThePC(t *testing.T) {
	launcher := &demoLauncher{}
	hub, err := NewHub(newDemoRemote(), ConfigStore{})
	if err != nil {
		t.Fatal(err)
	}
	hub.launcher = launcher
	ctx, cancel := context.WithCancel(context.Background())
	go hub.Run(ctx)
	server := httptest.NewServer((&Server{hub: hub, token: testToken, port: "8787", assets: os.DirFS("web/dist")}).Handler())
	t.Cleanup(func() {
		server.Close()
		cancel()
		<-hub.done
	})
	stream := openStream(t, server)

	if response := request(t, http.MethodGet, server.URL+"/api/apps", "", "", false); response.StatusCode != http.StatusUnauthorized {
		t.Errorf("liste sans cookie : statut %d", response.StatusCode)
	}
	var listed struct {
		Apps []App `json:"apps"`
	}
	if err := json.NewDecoder(request(t, http.MethodGet, server.URL+"/api/apps", "", "", true).Body).Decode(&listed); err != nil || !slices.Equal(listed.Apps, demoApps) {
		t.Fatalf("liste des applications : %+v (%v)", listed.Apps, err)
	}

	icon := request(t, http.MethodGet, server.URL+"/api/apps/icon?id="+url.QueryEscape("demo:Discord.lnk"), "", "", true)
	body, _ := io.ReadAll(icon.Body)
	if picture, err := png.Decode(bytes.NewReader(body)); err != nil || icon.Header.Get("Content-Type") != "image/png" || picture.Bounds().Dx() != 96 {
		t.Errorf("icône : type %q, erreur %v", icon.Header.Get("Content-Type"), err)
	}
	if response := request(t, http.MethodGet, server.URL+"/api/apps/icon?id=inconnue", "", "", true); response.StatusCode != http.StatusNotFound {
		t.Errorf("icône inconnue : statut %d ; attendu 404", response.StatusCode)
	}

	// Le bouton ne retient que l'identifiant : numéro et mode de MacroButtons sont ignorés.
	if status := post(t, server, "/api/macros/save", `{"label":"Discord","kind":"app","app":"demo:Discord.lnk","index":7,"mode":"hold"}`); status != http.StatusNoContent {
		t.Fatalf("déclaration : statut %d", status)
	}
	post(t, server, "/api/macros/save", `{"label":"Disparue","kind":"app","app":"demo:Ancienne.lnk"}`)
	state := waitForState(t, stream, func(state State) bool { return len(state.Macros) == 2 })
	if button := state.Macros[0]; button.App != "demo:Discord.lnk" || button.Mode != macroPulse || button.Index != 0 || button.On {
		t.Errorf("bouton inattendu : %+v", button)
	}
	if status := post(t, server, "/api/macros/trigger", `{"id":1,"on":true}`); status != http.StatusNoContent {
		t.Errorf("ouverture : statut %d", status)
	}
	if status := post(t, server, "/api/macros/trigger", `{"id":2,"on":true}`); status != http.StatusBadRequest {
		t.Errorf("application disparue : statut %d ; attendu 400", status)
	}
	launcher.mu.Lock()
	launched := slices.Clone(launcher.launched)
	launcher.mu.Unlock()
	if !slices.Equal(launched, []string{"demo:Discord.lnk"}) {
		t.Errorf("applications ouvertes : %q", launched)
	}

	for _, body := range []string{
		`{"label":"x","kind":"app"}`,
		`{"label":"x","kind":"app","app":"demo:a\nb.lnk"}`,
		`{"label":"x","kind":"app","app":"` + strings.Repeat("a", maxAppIDLen+1) + `"}`,
	} {
		if status := post(t, server, "/api/macros/save", body); status != http.StatusBadRequest {
			t.Errorf("%s : statut %d ; attendu 400", body[:min(len(body), 60)], status)
		}
	}
}
