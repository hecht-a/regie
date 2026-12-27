package main

import (
	"errors"
	"path/filepath"
	"strings"
	"testing"
)

func TestTheTrayMenuOffersEveryActionAndTicksTheStartup(t *testing.T) {
	texts := func(items []trayItem) string {
		var lines []string
		for _, item := range items {
			line := item.Text
			if item.Checked {
				line = "[x] " + line
			}
			lines = append(lines, line)
		}
		return strings.Join(lines, " | ")
	}
	on := trayMenu(autostartOn)
	for _, wanted := range []string{"Ouvrir dans le navigateur", "Afficher le QR code", "Afficher et copier le lien", "[x] Lancer à l'ouverture de session", "Vérifier les mises à jour", "Quitter"} {
		if !strings.Contains(texts(on), wanted) {
			t.Errorf("menu sans « %s » : %s", wanted, texts(on))
		}
	}
	if on[0].ID != 0 || !on[0].Grayed || !strings.Contains(on[0].Text, version) {
		t.Errorf("la première ligne dit la version, sans agir : %+v", on[0])
	}
	if strings.Contains(texts(trayMenu(autostartOff)), "[x]") {
		t.Error("lancement inactif : l'entrée ne doit pas être cochée")
	}
	// Désactivé dans Windows, ou inscrit sur un autre fichier : pas coché, un clic le rétablit.
	if strings.Contains(texts(trayMenu(autostartDisabled)), "[x]") || strings.Contains(texts(trayMenu(autostartElsewhere)), "[x]") {
		t.Error("un lancement qui ne se fera pas ne doit pas être coché")
	}
	if strings.Contains(texts(trayMenu(autostartUnknown)), "ouverture de session") {
		t.Error("hors Windows, le lancement à l'ouverture de session ne se propose pas")
	}
	// Chaque entrée qui agit a son propre numéro.
	seen := map[uintptr]bool{}
	for _, item := range on {
		if item.ID != 0 && seen[item.ID] {
			t.Errorf("numéro d'entrée en double : %d", item.ID)
		}
		seen[item.ID] = true
	}
}

func TestTheTrayTogglesTheStartupFromItsCurrentState(t *testing.T) {
	autostart := &demoAutostart{}
	actions := trayActions{autostart: autostart}
	for _, want := range []AutostartState{autostartOn, autostartOff} {
		state, _ := autostart.State()
		if err := actions.toggleAutostart(state); err != nil {
			t.Fatal(err)
		}
		if got, _ := autostart.State(); got != want {
			t.Errorf("après un clic : %s, attendu %s", got, want)
		}
	}
}

func TestTheLinkMessageShowsTheLinkAndSaysWhenItIsCopied(t *testing.T) {
	const link = "http://monpc.local:8787/?k=exemple"
	copied := linkMessage([]string{link}, true)
	if !strings.Contains(copied, link) || !strings.Contains(copied, "presse-papiers") {
		t.Errorf("message sans lien ou sans mention de la copie : %q", copied)
	}
	if strings.Contains(linkMessage([]string{link}, false), "presse-papiers") {
		t.Error("copie refusée : le message ne doit pas la promettre")
	}
	if !strings.Contains(linkMessage(nil, false), "Aucune adresse") {
		t.Error("sans réseau, le message doit le dire")
	}
}

func TestTheUpdateCheckSaysWhatItFound(t *testing.T) {
	cases := []struct {
		name   string
		status UpdateStatus
		err    error
		text   string
		offer  bool
	}{
		{"à jour", UpdateStatus{Current: "1.2.0", Latest: "v1.2.0", Enabled: true}, nil, "à jour (version 1.2.0)", false},
		{"nouvelle version", UpdateStatus{Current: "1.2.0", Latest: "v1.3.0", Enabled: true, Available: true}, nil, "version v1.3.0 est disponible", true},
		{"indisponible", UpdateStatus{Current: "dev", Reason: "le mode démo ne se met pas à jour"}, nil, "indisponible : le mode démo", false},
		{"sans réseau", UpdateStatus{Current: "1.2.0", Enabled: true}, errors.New("pas de réseau"), "Vérification impossible : pas de réseau", false},
	}
	for _, test := range cases {
		text, offer := updateOffer(test.status, test.err)
		if !strings.Contains(text, test.text) || offer != test.offer {
			t.Errorf("%s : %q (proposer : %t)", test.name, text, offer)
		}
	}
}

func TestTheTrayUpdateCheckOnlyTellsWhenNothingIsToInstall(t *testing.T) {
	updater := NewUpdater(filepath.Join(t.TempDir(), "regie.exe"), nil)
	updater.disabled = "le mode démo ne se met pas à jour"
	var told []string
	asked := false
	trayActions{updater: updater}.checkUpdate(func(text string) { told = append(told, text) }, func(string) bool {
		asked = true
		return true
	})
	if asked || len(told) != 1 || !strings.Contains(told[0], "indisponible") {
		t.Errorf("mise à jour indisponible : dit %q, question posée : %t", told, asked)
	}
}

func TestTheAccessCodeIsCreatedOnceAndTheFirstRunIsKnown(t *testing.T) {
	path := filepath.Join(t.TempDir(), "token")
	first, created, err := loadToken(path)
	if err != nil || !created || len(first) != tokenLength {
		t.Fatalf("premier lancement : %d caractères, créé : %t, erreur %v", len(first), created, err)
	}
	again, created, err := loadToken(path)
	if err != nil || created || again != first {
		t.Errorf("lancement suivant : même code attendu, créé : %t, erreur %v", created, err)
	}
}
