package main

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"image/png"
	"os"
	"path/filepath"
	"regexp"
	"sync"
	"time"
)

// Images des boutons : une photo ou un logo de l'utilisateur à la place de l'émoji. La
// tablette envoie une image PNG déjà réduite ; le serveur la décode, la réécrit lui-même
// (ce qui écarte tout ce qui n'est pas une image) et la range sous une empreinte de son
// contenu. Un bouton ne désigne jamais un fichier : seulement cette empreinte.

const (
	maxImageBytes = 512 << 10 // taille d'envoi maximale
	maxImageSide  = 512       // en pixels
	imageDirName  = "images"
	// Une image vient d'être envoyée : son bouton n'est pas encore enregistré. Elle est
	// gardée ce temps-là même si aucun bouton ne s'en sert.
	imageGrace = 15 * time.Minute
)

var imageIDPattern = regexp.MustCompile(`^[0-9a-f]{16}$`)

// ImageStore garde les images des boutons : en mémoire, et dans un dossier quand il y en
// a un (pas en mode démo).
type ImageStore struct {
	mu     sync.Mutex
	dir    string
	images map[string][]byte
	added  map[string]time.Time // moment de l'envoi, pour les images reçues depuis le lancement
	now    func() time.Time
}

func newImageStore(dataDirectory string) *ImageStore {
	store := &ImageStore{images: map[string][]byte{}, added: map[string]time.Time{}, now: time.Now}
	if dataDirectory != "" {
		store.dir = filepath.Join(dataDirectory, imageDirName)
	}
	return store
}

func (s *ImageStore) path(id string) string { return filepath.Join(s.dir, id+".png") }

// Add vérifie une image envoyée et la range ; elle rend son empreinte.
func (s *ImageStore) Add(upload []byte) (string, error) {
	if len(upload) == 0 || len(upload) > maxImageBytes {
		return "", fmt.Errorf("image vide ou trop lourde (%d Kio au plus)", maxImageBytes>>10)
	}
	picture, err := png.Decode(bytes.NewReader(upload))
	if err != nil {
		return "", errors.New("ce fichier n'est pas une image PNG lisible")
	}
	if size := picture.Bounds().Size(); size.X < 1 || size.Y < 1 || size.X > maxImageSide || size.Y > maxImageSide {
		return "", fmt.Errorf("image trop grande (%d px de côté au plus)", maxImageSide)
	}
	var clean bytes.Buffer
	if err := png.Encode(&clean, picture); err != nil {
		return "", err
	}
	sum := sha256.Sum256(clean.Bytes())
	id := hex.EncodeToString(sum[:8])
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.dir != "" {
		if err := os.MkdirAll(s.dir, 0o700); err != nil {
			return "", err
		}
		if err := os.WriteFile(s.path(id), clean.Bytes(), 0o600); err != nil {
			return "", err
		}
	}
	s.images[id], s.added[id] = clean.Bytes(), s.now()
	return id, nil
}

// Get rend une image par son empreinte.
func (s *ImageStore) Get(id string) ([]byte, bool) {
	if !imageIDPattern.MatchString(id) {
		return nil, false
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if picture, known := s.images[id]; known {
		return picture, true
	}
	if s.dir == "" {
		return nil, false
	}
	picture, err := os.ReadFile(s.path(id))
	if err != nil {
		return nil, false
	}
	s.images[id] = picture
	return picture, true
}

// Keep ne garde que les images encore utilisées par un bouton, et celles qui viennent
// d'être envoyées : leur bouton est peut-être encore ouvert dans l'éditeur.
func (s *ImageStore) Keep(used map[string]bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	kept := map[string]bool{}
	for id := range used {
		kept[id] = true
	}
	for id, at := range s.added {
		if s.now().Sub(at) < imageGrace {
			kept[id] = true
		} else {
			delete(s.added, id)
		}
	}
	used = kept
	for id := range s.images {
		if !used[id] {
			delete(s.images, id)
		}
	}
	if s.dir == "" {
		return
	}
	entries, err := os.ReadDir(s.dir)
	if err != nil {
		return
	}
	for _, entry := range entries {
		id := entry.Name()[:max(0, len(entry.Name())-len(".png"))]
		if !entry.IsDir() && imageIDPattern.MatchString(id) && !used[id] {
			_ = os.Remove(s.path(id))
		}
	}
}

// AddMacroImage range une image envoyée par la tablette, pour un bouton à enregistrer ensuite.
func (h *Hub) AddMacroImage(ctx context.Context, upload []byte) (string, error) {
	id, err := h.images.Add(upload)
	if err != nil {
		return "", invalid(err)
	}
	return id, nil
}

// usedImages liste les images que les boutons d'une configuration utilisent.
func (c Config) usedImages() map[string]bool {
	used := map[string]bool{}
	for _, macro := range c.Macros {
		if macro.Image != "" {
			used[macro.Image] = true
		}
	}
	return used
}
