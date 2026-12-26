package main

import (
	"errors"
	"fmt"
	"slices"
	"sync"
)

// Touches multimédia qu'un bouton peut presser sur le PC. La liste est fermée : la
// tablette nomme une touche de cette liste, jamais un code de touche.
const (
	mediaPlayPause = "playPause"
	mediaNext      = "next"
	mediaPrevious  = "previous"
	mediaStop      = "stop"
)

var mediaKeyNames = []string{mediaPlayPause, mediaNext, mediaPrevious, mediaStop}

// MediaKeys presse une touche multimédia, comme le ferait le clavier du PC : c'est le
// lecteur en cours (Spotify, Apple Music, un navigateur) qui y répond.
type MediaKeys interface {
	Press(name string) error
}

// noMediaKeys tient lieu de clavier quand il n'y en a pas (hors Windows).
type noMediaKeys struct{}

func (noMediaKeys) Press(string) error {
	return errors.New("touches multimédia indisponibles sur ce système")
}

// demoMediaKeys ne presse rien et retient ce qu'on lui demande : la démo ne doit pas
// mettre en pause la musique du PC où elle tourne.
type demoMediaKeys struct {
	mu      sync.Mutex
	pressed []string
	onPress func(name string) // le faux lecteur de la démo y réagit
}

func (d *demoMediaKeys) Press(name string) error {
	if !slices.Contains(mediaKeyNames, name) {
		return fmt.Errorf("touche multimédia inconnue : %q", name)
	}
	d.mu.Lock()
	defer d.mu.Unlock()
	d.pressed = append(d.pressed, name)
	if d.onPress != nil {
		d.onPress(name)
	}
	return nil
}
