package main

import (
	"errors"
	"io/fs"
	"path/filepath"
	"slices"
	"strings"
	"sync"
)

const maxApps = 500 // un menu Démarrer bien rempli en compte une à deux centaines

// ErrUnknownApp signale une application qui n'est pas (ou plus) dans le menu Démarrer.
var ErrUnknownApp = errors.New("application introuvable dans le menu Démarrer du PC")

// App est une application du PC qu'un bouton peut ouvrir : un raccourci du menu Démarrer.
type App struct {
	ID   string `json:"id"` // dossier du menu Démarrer et chemin du raccourci dans ce dossier
	Name string `json:"name"`
}

// Launcher ouvre les applications du PC. La liste vient toujours du PC : la tablette
// choisit dedans, elle ne fournit jamais ni chemin ni argument.
type Launcher interface {
	Apps() ([]App, error)
	Launch(id string) error
	Icon(id string) ([]byte, error) // image PNG
}

// noLauncher tient lieu de lanceur quand il n'y en a pas (hors Windows).
type noLauncher struct{}

func (noLauncher) Apps() ([]App, error)        { return nil, nil }
func (noLauncher) Launch(string) error         { return ErrUnknownApp }
func (noLauncher) Icon(string) ([]byte, error) { return nil, ErrUnknownApp }

// startMenuRoot est un dossier « Programmes » du menu Démarrer.
type startMenuRoot struct {
	scope string // préfixe des identifiants : "user" ou "common"
	path  string
}

// shortcut est un raccourci trouvé sur le disque.
type shortcut struct {
	App
	path string
}

// Les raccourcis de désinstallation encombrent la liste et ne s'ouvrent pas par mégarde.
var hiddenShortcutWords = []string{"uninstall", "désinstall", "desinstall"}

// listShortcuts parcourt les dossiers du menu Démarrer. Une application présente dans
// plusieurs dossiers n'apparaît qu'une fois : le premier dossier l'emporte.
func listShortcuts(roots []startMenuRoot) []shortcut {
	var found []shortcut
	seen := map[string]bool{}
	for _, root := range roots {
		// Un dossier absent ou illisible est simplement ignoré : l'autre suffit.
		_ = filepath.WalkDir(root.path, func(path string, entry fs.DirEntry, err error) error {
			if err != nil || entry.IsDir() {
				return nil
			}
			extension := strings.ToLower(filepath.Ext(path))
			if extension != ".lnk" && extension != ".url" {
				return nil
			}
			name := strings.TrimSuffix(entry.Name(), filepath.Ext(entry.Name()))
			key := strings.ToLower(name)
			if seen[key] || slices.ContainsFunc(hiddenShortcutWords, func(word string) bool { return strings.Contains(key, word) }) {
				return nil
			}
			relative, err := filepath.Rel(root.path, path)
			if err != nil {
				return nil
			}
			seen[key] = true
			found = append(found, shortcut{App: App{ID: root.scope + ":" + filepath.ToSlash(relative), Name: name}, path: path})
			return nil
		})
	}
	slices.SortFunc(found, func(a, b shortcut) int {
		return strings.Compare(strings.ToLower(a.Name), strings.ToLower(b.Name))
	})
	return found[:min(len(found), maxApps)]
}

// startMenuLauncher ouvre les raccourcis du menu Démarrer. L'ouverture et la lecture de
// l'icône sont confiées à Windows par deux fonctions fournies à la construction.
type startMenuLauncher struct {
	roots []startMenuRoot
	open  func(path string) error
	icon  func(path string) ([]byte, error)

	mu    sync.Mutex
	icons map[string][]byte // icônes déjà extraites, par chemin de raccourci
}

func (l *startMenuLauncher) Apps() ([]App, error) {
	shortcuts := listShortcuts(l.roots)
	apps := make([]App, len(shortcuts))
	for i, shortcut := range shortcuts {
		apps[i] = shortcut.App
	}
	return apps, nil
}

// find retrouve un raccourci par son identifiant. Le chemin ouvert est toujours celui
// que le parcours du disque a trouvé, jamais un chemin construit depuis la demande.
func (l *startMenuLauncher) find(id string) (string, error) {
	for _, shortcut := range listShortcuts(l.roots) {
		if shortcut.ID == id {
			return shortcut.path, nil
		}
	}
	return "", ErrUnknownApp
}

func (l *startMenuLauncher) Launch(id string) error {
	path, err := l.find(id)
	if err != nil {
		return err
	}
	return l.open(path)
}

func (l *startMenuLauncher) Icon(id string) ([]byte, error) {
	path, err := l.find(id)
	if err != nil {
		return nil, err
	}
	l.mu.Lock()
	defer l.mu.Unlock()
	if image, ok := l.icons[path]; ok {
		return image, nil
	}
	image, err := l.icon(path)
	if err != nil {
		return nil, err
	}
	if l.icons == nil {
		l.icons = map[string][]byte{}
	}
	l.icons[path] = image
	return image, nil
}
