package main

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"
)

// Mise à jour depuis les publications (« releases ») GitHub du dépôt d'où vient
// l'exécutable. La source est figée à la compilation : une interface ne peut que
// demander « installe la dernière version publiée », jamais choisir quoi installer.

// Fixés à la compilation par la CI (-ldflags "-X main.version=… -X main.updateRepository=…").
var (
	version          = "dev"
	updateRepository = "" // « propriétaire/dépôt » ; vide : mises à jour désactivées
)

const (
	updateAsset     = "regie.exe"
	updateMaxSize   = 64 << 20
	updateCacheTime = 10 * time.Minute // l'API GitHub limite les appels anonymes
	updateTimeout   = 2 * time.Minute
	githubAPI       = "https://api.github.com"
	githubDownloads = "https://github.com"
)

var (
	repositoryPattern = regexp.MustCompile(`^[A-Za-z0-9._-]+/[A-Za-z0-9._-]+$`)
	versionPattern    = regexp.MustCompile(`^v?(\d+)\.(\d+)\.(\d+)$`)

	errUpToDate = errors.New("Régie est déjà à jour")
)

// UpdateStatus est ce que l'interface affiche dans les réglages.
type UpdateStatus struct {
	Current   string `json:"current"`
	Latest    string `json:"latest"`
	Available bool   `json:"available"`
	Enabled   bool   `json:"enabled"`
	Reason    string `json:"reason"` // pourquoi les mises à jour sont indisponibles
}

// Updater vérifie et installe les mises à jour.
type Updater struct {
	current    string
	repository string
	executable string       // fichier à remplacer
	restart    func() error // relance le programme ; nil : mise à jour impossible ici
	disabled   string       // raison d'une désactivation volontaire (mode démo)

	client      *http.Client
	apiURL      string
	downloadURL string

	mu        sync.Mutex
	latest    string
	checkedAt time.Time
}

func NewUpdater(executable string, restart func() error) *Updater {
	return &Updater{
		current: version, repository: updateRepository, executable: executable, restart: restart,
		client: &http.Client{Timeout: updateTimeout}, apiURL: githubAPI, downloadURL: githubDownloads,
	}
}

func (u *Updater) unavailable() string {
	switch {
	case u.disabled != "":
		return u.disabled
	case u.restart == nil:
		return "la mise à jour automatique n'existe que sous Windows"
	case !repositoryPattern.MatchString(u.repository):
		return "cet exécutable ne vient pas d'une publication GitHub"
	case !directoryWritable(filepath.Dir(u.executable)):
		// Cas typique : regie.exe posé à la racine de C:\ ou dans Program Files.
		return fmt.Sprintf("Régie est dans un dossier protégé (%s). Déplace regie.exe dans un dossier personnel, "+
			"par exemple Documents, puis relance-le", filepath.Dir(u.executable))
	}
	return ""
}

// directoryWritable dit si le programme peut créer un fichier dans ce dossier : la mise
// à jour en a besoin pour remplacer l'exécutable.
func directoryWritable(directory string) bool {
	probe, err := os.CreateTemp(directory, ".regie-essai-*")
	if err != nil {
		return false
	}
	probe.Close()
	return os.Remove(probe.Name()) == nil
}

// parseVersion lit « v1.2.3 » ; ok est faux pour une version de développement.
func parseVersion(text string) (parts [3]int, ok bool) {
	match := versionPattern.FindStringSubmatch(text)
	if match == nil {
		return parts, false
	}
	for i := range parts {
		parts[i], _ = strconv.Atoi(match[i+1])
	}
	return parts, true
}

// newerVersion dit si `latest` doit remplacer `current`. Une version de développement
// est toujours remplacée par une version publiée.
func newerVersion(latest, current string) bool {
	published, ok := parseVersion(latest)
	if !ok {
		return false
	}
	installed, ok := parseVersion(current)
	if !ok {
		return true
	}
	for i := range published {
		if published[i] != installed[i] {
			return published[i] > installed[i]
		}
	}
	return false
}

func (u *Updater) get(ctx context.Context, url string) (*http.Response, error) {
	request, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return nil, err
	}
	request.Header.Set("User-Agent", "regie-updater")
	response, err := u.client.Do(request)
	if err != nil {
		return nil, err
	}
	if response.StatusCode != http.StatusOK {
		response.Body.Close()
		return nil, fmt.Errorf("%s : réponse %d", url, response.StatusCode)
	}
	return response, nil
}

// Check renvoie l'état des mises à jour ; `force` ignore le cache.
func (u *Updater) Check(ctx context.Context, force bool) (UpdateStatus, error) {
	status := UpdateStatus{Current: u.current, Reason: u.unavailable()}
	if status.Reason != "" {
		return status, nil
	}
	status.Enabled = true

	u.mu.Lock()
	defer u.mu.Unlock()
	if force || u.latest == "" || time.Since(u.checkedAt) > updateCacheTime {
		response, err := u.get(ctx, fmt.Sprintf("%s/repos/%s/releases/latest", u.apiURL, u.repository))
		if err != nil {
			return status, fmt.Errorf("vérification des mises à jour : %w", err)
		}
		defer response.Body.Close()
		var release struct {
			Tag string `json:"tag_name"`
		}
		if err := json.NewDecoder(io.LimitReader(response.Body, 1<<20)).Decode(&release); err != nil {
			return status, fmt.Errorf("réponse de GitHub illisible : %w", err)
		}
		if _, ok := parseVersion(release.Tag); !ok {
			return status, fmt.Errorf("numéro de version inattendu : %q", release.Tag)
		}
		u.latest, u.checkedAt = release.Tag, time.Now()
	}
	status.Latest = u.latest
	status.Available = newerVersion(u.latest, u.current)
	return status, nil
}

// Apply télécharge la dernière version, vérifie son empreinte, remplace l'exécutable
// puis relance le programme. Renvoie la version installée.
func (u *Updater) Apply(ctx context.Context) (string, error) {
	status, err := u.Check(ctx, true)
	if err != nil {
		return "", err
	}
	if !status.Enabled {
		return "", errors.New(status.Reason)
	}
	if !status.Available {
		return "", errUpToDate
	}
	base := fmt.Sprintf("%s/%s/releases/download/%s/%s", u.downloadURL, u.repository, status.Latest, updateAsset)
	expected, err := u.downloadChecksum(ctx, base+".sha256")
	if err != nil {
		return "", err
	}
	downloaded := u.executable + ".new"
	defer os.Remove(downloaded) // sans effet une fois le fichier mis en place
	if err := u.download(ctx, base, downloaded, expected); err != nil {
		return "", err
	}
	if err := replaceExecutable(u.executable, downloaded); err != nil {
		return "", err
	}
	if err := u.restart(); err != nil {
		return "", fmt.Errorf("version %s installée, mais relance impossible : %w", status.Latest, err)
	}
	return status.Latest, nil
}

// downloadChecksum lit l'empreinte SHA-256 publiée à côté de l'exécutable.
func (u *Updater) downloadChecksum(ctx context.Context, url string) (string, error) {
	response, err := u.get(ctx, url)
	if err != nil {
		return "", fmt.Errorf("empreinte de la mise à jour : %w", err)
	}
	defer response.Body.Close()
	content, err := io.ReadAll(io.LimitReader(response.Body, 1<<10))
	if err != nil {
		return "", err
	}
	fields := strings.Fields(string(content))
	if len(fields) == 0 || len(fields[0]) != sha256.Size*2 {
		return "", errors.New("empreinte de la mise à jour illisible")
	}
	return strings.ToLower(fields[0]), nil
}

func (u *Updater) download(ctx context.Context, url, destination, expected string) error {
	response, err := u.get(ctx, url)
	if err != nil {
		return fmt.Errorf("téléchargement de la mise à jour : %w", err)
	}
	defer response.Body.Close()
	file, err := os.OpenFile(destination, os.O_CREATE|os.O_TRUNC|os.O_WRONLY, 0o755)
	if err != nil {
		return err
	}
	hash := sha256.New()
	written, err := io.Copy(io.MultiWriter(file, hash), io.LimitReader(response.Body, updateMaxSize+1))
	if closeErr := file.Close(); err == nil {
		err = closeErr
	}
	switch {
	case err != nil:
		return fmt.Errorf("téléchargement de la mise à jour : %w", err)
	case written > updateMaxSize:
		return errors.New("mise à jour trop volumineuse")
	case hex.EncodeToString(hash.Sum(nil)) != expected:
		return errors.New("empreinte de la mise à jour incorrecte : fichier refusé")
	}
	return nil
}

// replaceExecutable met le nouveau fichier à la place de l'ancien. Windows interdit
// d'écraser un programme en cours d'exécution mais permet de le renommer : l'ancien
// devient « .old », supprimé au lancement suivant.
func replaceExecutable(executable, replacement string) error {
	previous := executable + ".old"
	_ = os.Remove(previous)
	if err := os.Rename(executable, previous); err != nil {
		return fmt.Errorf("mise à l'écart de l'ancienne version : %w", err)
	}
	if err := os.Rename(replacement, executable); err != nil {
		_ = os.Rename(previous, executable) // on remet l'ancienne version en place
		return fmt.Errorf("mise en place de la nouvelle version : %w", err)
	}
	return nil
}

// removePreviousExecutable efface l'ancienne version laissée par une mise à jour.
func removePreviousExecutable(executable string) {
	_ = os.Remove(executable + ".old")
}
