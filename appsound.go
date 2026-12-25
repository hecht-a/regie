package main

import (
	"errors"
	"math"
	"slices"
	"strings"
	"sync"
	"time"
)

// Volume par application : le mélangeur de volume de Windows. Windows sait quelles
// applications jouent du son et à quel volume ; Régie en donne la liste, détectée toute
// seule, et règle chacune sans toucher aux autres. Le son d'une application est baissé
// avant d'arriver dans Voicemeeter : cela marche donc avec toutes ses éditions.
//
// La télécommande désigne une application par l'identifiant que le PC lui a donné, et
// seule une application de la liste en cours est réglée : elle ne fournit ni chemin ni
// numéro de processus.

// ErrAppSilent signale une application qui n'est plus dans le mélangeur de Windows.
var ErrAppSilent = errors.New("cette application ne joue plus de son sur le PC")

// AppSound est une application présente dans le mélangeur de volume de Windows.
type AppSound struct {
	ID     string  `json:"id"`     // nom de son programme, en minuscules (spotify.exe)
	Name   string  `json:"name"`   // nom lisible, donné par le programme lui-même
	Volume float64 `json:"volume"` // de 0 (silence) à 1 (plein volume)
	Mute   bool    `json:"mute"`
	Active bool    `json:"active"` // elle joue du son en ce moment
	Peak   float64 `json:"peak"`   // niveau instantané, de 0 à 1, avant son réglage de volume
}

// AppMixer lit et règle le volume des applications du PC.
type AppMixer interface {
	Apps() ([]AppSound, error)
	Set(id string, volume float64, mute bool) error
	Icon(id string) ([]byte, error) // image PNG
}

// appVolumeLevel borne un volume demandé et l'arrondit au centième.
func appVolumeLevel(volume float64) (float64, error) {
	if math.IsNaN(volume) || math.IsInf(volume, 0) {
		return 0, errors.New("volume invalide")
	}
	return math.Round(min(1, max(0, volume))*100) / 100, nil
}

func sortAppSounds(apps []AppSound) {
	// Par nom, et non par activité : une ligne ne doit pas sauter sous le doigt quand
	// une application se tait.
	slices.SortFunc(apps, func(a, b AppSound) int {
		return strings.Compare(strings.ToLower(a.Name)+a.ID, strings.ToLower(b.Name)+b.ID)
	})
}

// noAppMixer tient lieu de mélangeur quand il n'y en a pas (hors Windows).
type noAppMixer struct{}

func (noAppMixer) Apps() ([]AppSound, error) {
	return nil, errors.New("volume par application indisponible sur ce système")
}
func (noAppMixer) Set(string, float64, bool) error { return ErrAppSilent }
func (noAppMixer) Icon(string) ([]byte, error)     { return nil, ErrAppSilent }

// demoAppMixer simule quelques applications : il ne touche pas au son du PC où tourne la démo.
type demoAppMixer struct {
	mu      sync.Mutex
	apps    []AppSound
	started time.Time
}

func newDemoAppMixer() *demoAppMixer {
	return &demoAppMixer{started: time.Now(), apps: []AppSound{
		{ID: "discord.exe", Name: "Discord", Volume: 1, Active: true},
		{ID: "jeu.exe", Name: "Jeu de course", Volume: 0.8, Active: true},
		{ID: "navigateur.exe", Name: "Navigateur", Volume: 1},
		{ID: "spotify.exe", Name: "Spotify", Volume: 0.6, Active: true},
	}}
}

// Apps fait respirer le niveau des applications qui jouent, chacune à son rythme.
func (d *demoAppMixer) Apps() ([]AppSound, error) {
	d.mu.Lock()
	defer d.mu.Unlock()
	apps := slices.Clone(d.apps)
	elapsed := time.Since(d.started).Seconds()
	for position := range apps {
		if apps[position].Active {
			wave := 0.5 + 0.5*math.Sin(elapsed*(1.7+float64(position)*0.6)+float64(position))
			apps[position].Peak = math.Round((0.15+0.6*wave*wave)*100) / 100
		}
	}
	return apps, nil
}

func (d *demoAppMixer) Set(id string, volume float64, mute bool) error {
	d.mu.Lock()
	defer d.mu.Unlock()
	position := slices.IndexFunc(d.apps, func(app AppSound) bool { return app.ID == id })
	if position < 0 {
		return ErrAppSilent
	}
	d.apps[position].Volume, d.apps[position].Mute = volume, mute
	return nil
}

// Icon dessine la même pastille de couleur que le faux menu Démarrer.
func (d *demoAppMixer) Icon(id string) ([]byte, error) {
	d.mu.Lock()
	position := slices.IndexFunc(d.apps, func(app AppSound) bool { return app.ID == id })
	d.mu.Unlock()
	if position < 0 {
		return nil, ErrAppSilent
	}
	return demoIcon(demoIconColors[position%len(demoIconColors)])
}
