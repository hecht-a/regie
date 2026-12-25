//go:build windows

package main

import (
	"bytes"
	"errors"
	"testing"
	"time"
)

// Le mélangeur lu ici est celui du PC où tourne le test. Rien n'y est changé : le seul
// réglage envoyé redonne à une application le volume qu'elle a déjà. Les noms des
// applications ne sont pas affichés.
func TestTheWindowsMixerIsReadAndSet(t *testing.T) {
	if got := comGUID("BCDE0395-E52F-467C-8E3D-C4579291692E"); got != [16]byte{0x95, 0x03, 0xDE, 0xBC, 0x2F, 0xE5, 0x7C, 0x46, 0x8E, 0x3D, 0xC4, 0x57, 0x92, 0x91, 0x69, 0x2E} {
		t.Fatalf("identifiant COM mal ordonné : % X", got)
	}
	mixer := newAppMixer()
	apps, err := mixer.Apps()
	if err != nil {
		t.Fatalf("lecture du mélangeur : %v", err)
	}
	t.Logf("%d application(s) dans le mélangeur de ce PC", len(apps))
	// La liste est relue plusieurs fois par seconde quand la fenêtre est ouverte : elle
	// doit rester légère pour le PC.
	started := time.Now()
	const readings = 20
	for range readings {
		if _, err := mixer.Apps(); err != nil {
			t.Fatal(err)
		}
	}
	each := time.Since(started) / readings
	t.Logf("une lecture du mélangeur : %s", each)
	if each > 150*time.Millisecond {
		t.Errorf("lecture du mélangeur trop lente pour un vumètre : %s", each)
	}
	for _, app := range apps {
		if app.ID == "" || app.Name == "" || app.Volume < 0 || app.Volume > 1 || app.Peak < 0 || app.Peak > 1 || isMixerProgram(app.ID) {
			t.Errorf("application mal décrite (identifiant de %d caractères, nom de %d, volume %v)", len(app.ID), len(app.Name), app.Volume)
		}
	}
	if err := mixer.Set("regie-application-absente.exe", 0.5, false); !errors.Is(err, ErrAppSilent) {
		t.Errorf("une application absente du mélangeur doit être refusée : %v", err)
	}
	if _, err := mixer.Icon("regie-application-absente.exe"); !errors.Is(err, ErrAppSilent) {
		t.Errorf("pas d'icône pour une application absente : %v", err)
	}
	if len(apps) == 0 {
		t.Skip("aucune application ne joue de son sur ce PC : réglage et icône non essayés")
	}
	first := apps[0]
	if err := mixer.Set(first.ID, first.Volume, first.Mute); err != nil {
		t.Errorf("redonner son propre volume à une application : %v", err)
	}
	again, err := mixer.Apps()
	if err != nil || len(again) == 0 || again[0].ID != first.ID || again[0].Volume != first.Volume || again[0].Mute != first.Mute {
		t.Logf("avant : %v %v, après : %d application(s)", first.Volume, first.Mute, len(again))
		t.Errorf("le volume relu a changé alors qu'il ne devait pas (erreur : %v)", err)
	}
	icon, err := mixer.Icon(first.ID)
	if err != nil || !bytes.HasPrefix(icon, []byte("\x89PNG")) {
		t.Errorf("icône de l'application : %d octets, %v", len(icon), err)
	}
}
