//go:build windows

package main

import (
	"errors"
	"slices"
	"testing"
	"time"
)

// Le lecteur interrogé est celui du PC où tourne le test. Ce qu'il joue n'est pas
// affiché : seulement s'il y a un morceau, et la longueur de ce qui a été lu.
func TestTheTrackPlayingOnThisPCIsRead(t *testing.T) {
	player := newPlayer()
	started := time.Now()
	const readings = 20
	var track Track
	var picture []byte
	for range readings {
		var err error
		if track, picture, err = player.Current(""); err != nil {
			t.Fatalf("lecture du morceau en cours : %v", err)
		}
	}
	t.Logf("un lecteur s'annonce : %v ; titre de %d caractères, artiste de %d, vignette de %d octets ; %d lecteur(s), durée annoncée : %v ; %s par lecture",
		track.Found, len([]rune(track.Title)), len([]rune(track.Artist)), len(picture), len(track.Players), track.Duration > 0, time.Since(started)/readings)
	if !track.Found && (track.Title != "" || track.Playing || len(picture) != 0 || len(track.Players) != 0) {
		t.Errorf("sans lecteur, rien ne doit être rendu")
	}
	if track.Found && !slices.ContainsFunc(track.Players, func(player Player) bool { return player.ID == track.Player && player.Name != "" }) {
		t.Errorf("le lecteur montré doit figurer, avec un nom, parmi les %d lecteurs", len(track.Players))
	}
	if track.Position < 0 || track.Position > track.Duration {
		t.Errorf("position hors du morceau : %d ms sur %d", track.Position, track.Duration)
	}
	if err := player.Command("lecteur-absent", mediaPlayPause); !errors.Is(err, errPlayerGone) {
		t.Errorf("commande à un lecteur absent : %v ; attendu « plus là »", err)
	}
}
