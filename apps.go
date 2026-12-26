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

// storeScope préfixe l'identifiant d'une application installée par le Microsoft Store.
const storeScope = "store"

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
	// Running dit si l'application a une fenêtre ouverte. Quand on ne peut pas le savoir
	// (application inconnue, ou que le PC ne sait pas reconnaître), la réponse est oui :
	// un bouton qui en dépend reste alors visible plutôt que de disparaître à tort.
	Running(id string) bool
}

// noLauncher tient lieu de lanceur quand il n'y en a pas (hors Windows).
type noLauncher struct{}

func (noLauncher) Apps() ([]App, error)        { return nil, nil }
func (noLauncher) Launch(string) error         { return ErrUnknownApp }
func (noLauncher) Icon(string) ([]byte, error) { return nil, ErrUnknownApp }
func (noLauncher) Running(string) bool         { return true }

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

// startMenuLauncher ouvre les applications du menu Démarrer : ses raccourcis, lus sur le
// disque, et les applications installées par le Microsoft Store, qui n'y ont pas de
// raccourci et que Windows liste à part (`packaged`, facultatif). L'ouverture et la
// lecture de l'icône sont confiées à Windows par deux fonctions fournies à la construction.
type startMenuLauncher struct {
	roots    []startMenuRoot
	packaged func() []shortcut
	open     func(path string) error
	icon     func(path string) ([]byte, error)
	// probe rend de quoi dire si l'application d'un raccourci est ouverte, ou nil si le
	// PC ne sait pas la reconnaître. Facultatif.
	probe func(path string) func() bool

	mu     sync.Mutex
	icons  map[string][]byte      // icônes déjà extraites, par chemin de raccourci
	probes map[string]func() bool // de quoi reconnaître chaque application guettée, par identifiant
}

// all rend tout ce que le menu Démarrer propose, dans l'ordre alphabétique. Une
// application du Store qui porte le nom d'un raccourci n'est pas ajoutée : c'est la même.
func (l *startMenuLauncher) all() []shortcut {
	found := listShortcuts(l.roots)
	if l.packaged == nil {
		return found
	}
	seen := map[string]bool{}
	for _, shortcut := range found {
		seen[strings.ToLower(shortcut.Name)] = true
	}
	for _, app := range l.packaged() {
		if key := strings.ToLower(app.Name); app.Name != "" && !seen[key] {
			seen[key] = true
			found = append(found, app)
		}
	}
	slices.SortStableFunc(found, func(a, b shortcut) int {
		return strings.Compare(strings.ToLower(a.Name), strings.ToLower(b.Name))
	})
	return found[:min(len(found), maxApps)]
}

func (l *startMenuLauncher) Apps() ([]App, error) {
	shortcuts := l.all()
	apps := make([]App, len(shortcuts))
	for i, shortcut := range shortcuts {
		apps[i] = shortcut.App
	}
	return apps, nil
}

// find retrouve une application par son identifiant. Le chemin ouvert est toujours celui
// que le PC a trouvé lui-même, jamais un chemin construit depuis la demande.
func (l *startMenuLauncher) find(id string) (string, error) {
	for _, shortcut := range l.all() {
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

func (l *startMenuLauncher) Running(id string) bool {
	l.mu.Lock()
	probe, prepared := l.probes[id]
	l.mu.Unlock()
	if !prepared {
		path, err := l.find(id)
		if err != nil || l.probe == nil {
			return true
		}
		// Lire le raccourci coûte un appel à Windows : on ne le fait qu'une fois.
		probe = l.probe(path)
		l.mu.Lock()
		if l.probes == nil {
			l.probes = map[string]func() bool{}
		}
		l.probes[id] = probe
		l.mu.Unlock()
	}
	return probe == nil || probe()
}
