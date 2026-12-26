package main

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"log"
	"sync"
	"time"
)

// Le morceau en lecture sur le PC : son titre, son artiste, sa vignette, et s'il joue ou
// s'il est en pause. Windows le sait pour tout lecteur qui s'annonce à lui (Spotify, Apple
// Music, un navigateur) : c'est ce que montre sa bulle de volume.

const trackInterval = 2 * time.Second // entre deux lectures du morceau en cours

// Track décrit le morceau en lecture.
type Track struct {
	Found   bool   `json:"found"` // un lecteur s'annonce à Windows
	Playing bool   `json:"playing"`
	Title   string `json:"title"`
	Artist  string `json:"artist"`
	// Picture est l'empreinte de la vignette : elle change avec l'image, pour que la
	// tablette sache quand la redemander. Vide sans vignette.
	Picture string `json:"picture,omitempty"`
}

// NowPlaying lit le morceau en cours et sa vignette (nil s'il n'en a pas).
type NowPlaying interface {
	Current() (Track, []byte, error)
}

// noPlayer tient lieu de lecteur là où Windows n'est pas là pour le dire.
type noPlayer struct{}

func (noPlayer) Current() (Track, []byte, error) { return Track{}, nil, nil }

func pictureMark(picture []byte) string {
	if len(picture) == 0 {
		return ""
	}
	sum := sha256.Sum256(picture)
	return hex.EncodeToString(sum[:6])
}

// demoPlayer simule un lecteur : deux morceaux, que les touches multimédia de la démo
// mettent en pause ou font avancer.
type demoPlayer struct {
	mu      sync.Mutex
	track   int
	playing bool
}

var demoTracks = []Track{
	{Found: true, Title: "Nuit blanche", Artist: "Les Démonstrateurs"},
	{Found: true, Title: "Le grand ruban", Artist: "Orchestre du simulateur"},
}

func newDemoPlayer() *demoPlayer { return &demoPlayer{playing: true} }

func (d *demoPlayer) Current() (Track, []byte, error) {
	d.mu.Lock()
	defer d.mu.Unlock()
	track := demoTracks[d.track]
	track.Playing = d.playing
	picture, err := demoIcon(demoIconColors[(d.track+3)%len(demoIconColors)])
	return track, picture, err
}

// press fait réagir le faux lecteur à une touche multimédia.
func (d *demoPlayer) press(key string) {
	d.mu.Lock()
	defer d.mu.Unlock()
	switch key {
	case mediaPlayPause:
		d.playing = !d.playing
	case mediaStop:
		d.playing = false
	case mediaNext:
		d.track = (d.track + 1) % len(demoTracks)
	case mediaPrevious:
		d.track = (d.track + len(demoTracks) - 1) % len(demoTracks)
	}
}

// FollowPlayer relit le morceau en cours à intervalle régulier, tant qu'une interface
// regarde, et le diffuse quand il change. La lecture se fait hors de la boucle du mixeur :
// Windows peut y mettre un moment.
func (h *Hub) FollowPlayer(ctx context.Context, player NowPlaying, every time.Duration) {
	ticker := time.NewTicker(every)
	defer ticker.Stop()
	failed := false
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
		watched := false
		if h.do(ctx, func() error { watched = len(h.subscribers) > 0; return nil }) != nil || !watched {
			continue
		}
		track, picture, err := player.Current()
		if err != nil {
			if !failed {
				log.Printf("morceau en cours illisible : %v", err)
			}
			failed = true
			continue
		}
		failed = false
		track.Picture = pictureMark(picture)
		_ = h.do(ctx, func() error {
			if track != h.track {
				h.track, h.picture = track, picture
				h.broadcast(event("playing", track))
			}
			return nil
		})
	}
}

// TrackPicture rend la vignette du morceau en cours ; nil s'il n'en a pas.
func (h *Hub) TrackPicture(ctx context.Context) ([]byte, error) {
	var picture []byte
	err := h.do(ctx, func() error {
		picture = h.picture
		return nil
	})
	return picture, err
}
