//go:build windows

package main

import (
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
		if track, picture, err = player.Current(); err != nil {
			t.Fatalf("lecture du morceau en cours : %v", err)
		}
	}
	t.Logf("un lecteur s'annonce : %v ; titre de %d caractères, artiste de %d, vignette de %d octets ; %s par lecture",
		track.Found, len([]rune(track.Title)), len([]rune(track.Artist)), len(picture), time.Since(started)/readings)
	if !track.Found && (track.Title != "" || track.Playing || len(picture) != 0) {
		t.Errorf("sans lecteur, rien ne doit être rendu")
	}
}
