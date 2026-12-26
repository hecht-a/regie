package main

import (
	"context"
	"errors"
	"fmt"
	"maps"
	"slices"
	"strings"
	"time"
	"unicode"
)

// Bouton conditionnel : il n'est montré que lorsqu'une application du PC est ouverte, ou
// que telle scène est la dernière rappelée. La condition se choisit dans des listes que le
// PC fournit (ses applications, ses scènes) ; c'est le serveur qui dit si elle est remplie,
// et l'interface range alors le bouton « en sommeil ».

const (
	showIfApp   = "app"   // une application du menu Démarrer a une fenêtre ouverte
	showIfScene = "scene" // cette scène est la dernière rappelée ou enregistrée

	appWatchInterval = 2 * time.Second // entre deux regards sur les applications ouvertes
)

// normalizeShowIf valide la condition d'affichage et efface ce qu'elle n'utilise pas.
func normalizeShowIf(macro Macro) (Macro, error) {
	app, scene := macro.ShowApp, macro.ShowScene
	macro.ShowApp, macro.ShowScene = "", ""
	switch macro.ShowIf {
	case "":
	case showIfApp:
		// Comme pour un bouton d'application, l'identifiant n'est qu'une clé dans la
		// liste que le PC dresse lui-même.
		if app == "" || len(app) > maxAppIDLen || strings.ContainsFunc(app, unicode.IsControl) {
			return macro, errors.New("application de la condition manquante ou invalide")
		}
		macro.ShowApp = app
	case showIfScene:
		name, err := normalizeName(scene)
		if err != nil {
			return macro, fmt.Errorf("scène de la condition : %w", err)
		}
		macro.ShowScene = name
	default:
		return macro, fmt.Errorf("condition d'affichage inconnue : %q", macro.ShowIf)
	}
	return macro, nil
}

// checkShowIf vérifie que la scène d'une condition existe.
func (c Config) checkShowIf(macro Macro) error {
	if macro.ShowIf == showIfScene && c.sceneIndex(macro.ShowScene) < 0 {
		return fmt.Errorf("scène inconnue : %q", macro.ShowScene)
	}
	return nil
}

// watchedApps rend les applications dont dépend l'affichage d'au moins un bouton.
func (c Config) watchedApps() []string {
	var apps []string
	for _, macro := range c.Macros {
		if macro.ShowIf == showIfApp && !slices.Contains(apps, macro.ShowApp) {
			apps = append(apps, macro.ShowApp)
		}
	}
	return apps
}

// forgetScene oublie une scène supprimée : elle n'est plus la scène active, et les boutons
// qui n'apparaissaient qu'avec elle redeviennent toujours visibles, plutôt que de
// disparaître pour de bon.
func (c *Config) forgetScene(name string) {
	if c.ActiveScene == name {
		c.ActiveScene = ""
	}
	for i := range c.Macros {
		if c.Macros[i].ShowIf == showIfScene && c.Macros[i].ShowScene == name {
			c.Macros[i].ShowIf, c.Macros[i].ShowScene = "", ""
		}
	}
}

// renameScene suit une scène renommée : elle reste la scène active si elle l'était, et les
// boutons qui la rappellent ou qui n'apparaissent qu'avec elle prennent son nouveau nom.
func (c *Config) renameScene(name, to string) {
	if c.ActiveScene == name {
		c.ActiveScene = to
	}
	for i := range c.Macros {
		if c.Macros[i].Kind == macroKindScene && c.Macros[i].Scene == name {
			c.Macros[i].Scene = to
		}
		if c.Macros[i].ShowIf == showIfScene && c.Macros[i].ShowScene == name {
			c.Macros[i].ShowScene = to
		}
	}
}

// dormant dit si un bouton conditionnel est en sommeil : sa condition n'est pas remplie.
// Tant qu'on ne sait pas encore si son application est ouverte, il reste visible.
func (h *Hub) dormant(macro Macro) bool {
	switch macro.ShowIf {
	case showIfApp:
		open, known := h.appsOpen[macro.ShowApp]
		return known && !open
	case showIfScene:
		return h.config.ActiveScene != macro.ShowScene
	}
	return false
}

// activateScene retient la scène qu'on vient de rappeler : c'est elle qui est « active »
// pour les boutons conditionnels, jusqu'à la suivante.
func (h *Hub) activateScene(name string) error {
	if h.config.ActiveScene == name {
		return nil
	}
	updated := h.config
	updated.ActiveScene = name
	return h.saveConfig(updated)
}

// FollowApps regarde à intervalle régulier si les applications dont dépendent des boutons
// sont ouvertes, tant qu'une interface regarde, et rafraîchit l'état quand cela change.
// Le regard se fait hors de la boucle du mixeur : Windows énumère alors ses fenêtres.
func (h *Hub) FollowApps(ctx context.Context, every time.Duration) {
	ticker := time.NewTicker(every)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
		var watched []string
		err := h.do(ctx, func() error {
			if len(h.subscribers) > 0 {
				watched = h.config.watchedApps()
			}
			return nil
		})
		if err != nil || len(watched) == 0 {
			continue
		}
		open := make(map[string]bool, len(watched))
		for _, id := range watched {
			open[id] = h.launcher.Running(id)
		}
		_ = h.do(ctx, func() error {
			if !maps.Equal(open, h.appsOpen) {
				h.appsOpen, h.refresh = open, true
			}
			return nil
		})
	}
}
