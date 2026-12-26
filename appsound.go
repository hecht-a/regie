package main

import (
	"context"
	"errors"
	"log"
	"maps"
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

// ───────────── Volume retenu ─────────────
//
// Certaines applications repartent à plein volume à chaque lancement. Le volume qu'on
// choisit dans Régie est retenu, par programme, et remis quand l'application revient dans
// le mélangeur de Windows. Un volume réglé ailleurs (dans Windows) n'est pas retenu.

const (
	appSoundWatchInterval = 3 * time.Second // entre deux regards sur le mélangeur de Windows
	maxRememberedApps     = 64
	appVolumeSlack        = 0.005 // en deçà, deux volumes arrondis au centième sont les mêmes
)

// keptAppVolumes ne garde d'une liste enregistrée que des volumes valides, dans la limite prévue.
func keptAppVolumes(volumes map[string]float64) map[string]float64 {
	kept := map[string]float64{}
	for _, id := range slices.Sorted(maps.Keys(volumes)) {
		volume, err := appVolumeLevel(volumes[id])
		if err == nil && id != "" && len(id) <= maxAppIDLen && len(kept) < maxRememberedApps {
			kept[id] = volume
		}
	}
	if len(kept) == 0 {
		return nil
	}
	return kept
}

// RememberAppVolume retient le volume qu'on vient de donner à une application de la liste.
// L'écriture sur le disque attend le prochain regard sur le mélangeur : un curseur qu'on
// glisse règle vingt fois par seconde.
func (h *Hub) RememberAppVolume(ctx context.Context, id string, volume float64) error {
	return h.do(ctx, func() error {
		known, remembered := h.config.AppVolumes[id]
		if (remembered && known == volume) || (!remembered && len(h.config.AppVolumes) >= maxRememberedApps) {
			return nil
		}
		// Une nouvelle table à chaque fois : celle d'avant peut être en cours de lecture ailleurs.
		volumes := maps.Clone(h.config.AppVolumes)
		if volumes == nil {
			volumes = map[string]float64{}
		}
		volumes[id] = volume
		h.config.AppVolumes, h.appVolumesNew = volumes, true
		return nil
	})
}

// appsToRestore rend les applications qui viennent d'arriver dans le mélangeur avec un
// autre volume que celui retenu pour elles.
func appsToRestore(present map[string]bool, apps []AppSound, remembered map[string]float64) []AppSound {
	var back []AppSound
	for _, app := range apps {
		volume, known := remembered[app.ID]
		if known && !present[app.ID] && math.Abs(app.Volume-volume) > appVolumeSlack {
			app.Volume = volume
			back = append(back, app)
		}
	}
	return back
}

// FollowAppSounds regarde le mélangeur de Windows à intervalle régulier et remet son
// volume retenu à une application qui y revient. Il travaille même sans interface
// ouverte : c'est au lancement d'une application qu'on l'attend. Sans volume retenu, il
// ne regarde rien.
func (h *Hub) FollowAppSounds(ctx context.Context, mixer AppMixer, every time.Duration) {
	ticker := time.NewTicker(every)
	defer ticker.Stop()
	present := map[string]bool{}
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
		var remembered map[string]float64
		err := h.do(ctx, func() error {
			if h.appVolumesNew {
				h.appVolumesNew = false
				if err := h.store.Save(h.config); err != nil {
					log.Printf("volumes d'application non enregistrés : %v", err)
				}
			}
			remembered = h.config.AppVolumes
			return nil
		})
		if err != nil || len(remembered) == 0 {
			continue
		}
		apps, err := mixer.Apps()
		if err != nil {
			continue
		}
		for _, app := range appsToRestore(present, apps, remembered) {
			if err := mixer.Set(app.ID, app.Volume, app.Mute); err != nil {
				log.Printf("volume retenu non remis à %s : %v", app.ID, err)
			}
		}
		present = make(map[string]bool, len(apps))
		for _, app := range apps {
			present[app.ID] = true
		}
	}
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

// leave retire une application du faux mélangeur, comme si on la fermait, et la rend.
func (d *demoAppMixer) leave(id string) AppSound {
	d.mu.Lock()
	defer d.mu.Unlock()
	position := slices.IndexFunc(d.apps, func(app AppSound) bool { return app.ID == id })
	if position < 0 {
		return AppSound{}
	}
	app := d.apps[position]
	d.apps = slices.Delete(d.apps, position, position+1)
	return app
}

// join remet une application dans le faux mélangeur, comme si on la relançait.
func (d *demoAppMixer) join(app AppSound) {
	d.mu.Lock()
	defer d.mu.Unlock()
	d.apps = append(d.apps, app)
	sortAppSounds(d.apps)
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
