//go:build windows

package main

import (
	"testing"
	"unsafe"
)

// Aucune touche n'est pressée ici : le test couperait la musique du PC où il tourne.
func TestMediaKeysMatchWhatWindowsExpects(t *testing.T) {
	// SendInput refuse une entrée qui n'a pas la taille d'INPUT : 40 octets en 64 bits.
	if size := unsafe.Sizeof(keyboardInput{}); size != 40 {
		t.Errorf("taille d'une entrée de clavier : %d octets ; attendu 40", size)
	}
	for _, name := range mediaKeyNames {
		if _, known := mediaVirtualKeys[name]; !known {
			t.Errorf("la touche %q n'a pas de code Windows", name)
		}
	}
	if len(mediaVirtualKeys) != len(mediaKeyNames) {
		t.Errorf("%d codes pour %d touches", len(mediaVirtualKeys), len(mediaKeyNames))
	}
	if err := newMediaKeys().Press("volumeUp"); err == nil {
		t.Error("une touche hors liste doit être refusée")
	}
}
