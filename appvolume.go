package main

import (
	"context"
	"errors"
	"fmt"
	"log"
	"math"
	"regexp"
	"slices"
	"strings"
	"time"
)

// Volume par application : Voicemeeter Potato sait baisser ou couper une application
// (Spotify, un jeu) à l'intérieur d'une entrée virtuelle, en la désignant par son nom.
// L'API ne donne ni la liste des applications ni leur volume : le nom se saisit une fois,
// et Régie retient le dernier réglage qu'il a envoyé.

const (
	maxAppVolumes   = 16
	configSaveDelay = 2 * time.Second // un curseur d'application n'écrit pas sur le disque à chaque pas
)

// Le nom d'une application part dans un script de Voicemeeter, entre guillemets : seuls
// des lettres, des chiffres, des espaces et quelques signes sans effet y sont admis. Ni
// guillemet, ni parenthèse, ni point-virgule, ni virgule : rien qui puisse en sortir.
var appNamePattern = regexp.MustCompile(`^[\p{L}\p{N}][\p{L}\p{N} ._+-]{0,31}$`)

// AppVolume est le dernier réglage envoyé pour une application d'une entrée virtuelle.
type AppVolume struct {
	Strip int     `json:"strip"`
	Name  string  `json:"name"`
	Gain  float64 `json:"gain"` // de 0 (silence) à 1 (plein volume)
	Mute  bool    `json:"mute"`
}

func normalizeAppName(name string) (string, error) {
	name = strings.TrimSpace(name)
	if !appNamePattern.MatchString(name) {
		return "", errors.New("nom d'application invalide : des lettres, des chiffres, des espaces, et . _ + - (32 caractères au plus)")
	}
	return name, nil
}

// Une application se reconnaît à son nom, sans tenir compte des majuscules.
func (c Config) appVolumeIndex(strip int, name string) int {
	return slices.IndexFunc(c.AppVolumes, func(app AppVolume) bool { return app.Strip == strip && strings.EqualFold(app.Name, name) })
}

func appVolumeScript(app AppVolume) string {
	return fmt.Sprintf("Strip[%d].AppGain=(\"%s\", %.2f);Strip[%d].AppMute=(\"%s\", %d);", app.Strip, app.Name, app.Gain, app.Strip, app.Name, bit(app.Mute))
}

// appStrip vérifie que cette entrée sait régler le volume d'une application.
func (l Layout) appStrip(strip int) error {
	switch {
	case !l.AppVolumes:
		return errors.New("seul Voicemeeter Potato règle le volume d'une application")
	case strip < len(l.PhysicalStrips) || strip >= len(l.stripNames()):
		return errors.New("le volume d'une application se règle sur une entrée virtuelle")
	}
	return nil
}

// SetAppVolume règle le volume d'une application dans une entrée virtuelle, et la retient.
func (h *Hub) SetAppVolume(ctx context.Context, strip int, name string, gain float64, mute bool) error {
	return h.do(ctx, func() error {
		name, err := normalizeAppName(name)
		if err != nil {
			return invalid(err)
		}
		if !h.connected {
			return ErrNoServer
		}
		if err := h.layout.appStrip(strip); err != nil {
			return invalid(err)
		}
		if math.IsNaN(gain) {
			return invalid(errors.New("volume invalide"))
		}
		app := AppVolume{Strip: strip, Name: name, Gain: math.Round(min(1, max(0, gain))*100) / 100, Mute: mute}
		position := h.config.appVolumeIndex(strip, name)
		if position < 0 && len(h.config.AppVolumes) >= maxAppVolumes {
			return invalid(fmt.Errorf("%d applications au plus", maxAppVolumes))
		}
		if position >= 0 {
			app.Name = h.config.AppVolumes[position].Name // le nom garde l'écriture de sa déclaration
		}
		if err := h.run(appVolumeScript(app)); err != nil {
			return err
		}
		updated := h.config
		updated.AppVolumes = slices.Clone(h.config.AppVolumes)
		if position < 0 {
			updated.AppVolumes = append(updated.AppVolumes, app)
			return h.saveConfig(updated)
		}
		// Un curseur qui glisse envoie beaucoup de valeurs : la dernière sera écrite sur le
		// disque un peu plus tard, d'un seul coup.
		updated.AppVolumes[position] = app
		h.config, h.refresh = updated, true
		h.unsaved = time.Now().Add(configSaveDelay)
		return nil
	})
}

// DeleteAppVolume oublie une application, après lui avoir rendu son plein volume : elle
// ne doit pas rester baissée ou coupée sans plus rien pour la régler.
func (h *Hub) DeleteAppVolume(ctx context.Context, strip int, name string) error {
	return h.do(ctx, func() error {
		position := h.config.appVolumeIndex(strip, name)
		if position < 0 {
			return invalid(fmt.Errorf("application inconnue : %q", name))
		}
		app := h.config.AppVolumes[position]
		if h.connected && h.layout.appStrip(strip) == nil && appNamePattern.MatchString(app.Name) {
			if err := h.run(appVolumeScript(AppVolume{Strip: strip, Name: app.Name, Gain: 1})); err != nil {
				return err
			}
		}
		updated := h.config
		updated.AppVolumes = slices.Delete(slices.Clone(h.config.AppVolumes), position, position+1)
		return h.saveConfig(updated)
	})
}

// appVolumes rend les applications que cette édition de Voicemeeter sait régler.
func (h *Hub) appVolumes() []AppVolume {
	apps := []AppVolume{}
	for _, app := range h.config.AppVolumes {
		if h.layout.appStrip(app.Strip) == nil {
			apps = append(apps, app)
		}
	}
	return apps
}

// flushConfig écrit la configuration restée en attente, à son échéance (ou tout de suite,
// à l'arrêt, avec une heure nulle).
func (h *Hub) flushConfig(now time.Time) {
	if h.unsaved.IsZero() || (!now.IsZero() && now.Before(h.unsaved)) {
		return
	}
	h.unsaved = time.Time{}
	if err := h.store.Save(h.config); err != nil {
		log.Printf("enregistrement de la configuration : %v", err)
	}
}
