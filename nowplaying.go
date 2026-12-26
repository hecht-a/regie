package main

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"log"
	"slices"
	"strings"
	"sync"
	"time"
)

// Le morceau en lecture sur le PC : son titre, son artiste, sa vignette, où il en est, et
// s'il joue ou s'il est en pause. Windows le sait pour tout lecteur qui s'annonce à lui
// (Spotify, Apple Music, un navigateur) : c'est ce que montre sa bulle de volume. Quand
// plusieurs s'annoncent à la fois, la tablette choisit lequel elle montre et commande.

const (
	trackInterval = time.Second // entre deux lectures du morceau en cours
	// Une commande vient de partir d'ici : le lecteur y répond en une fraction de seconde,
	// et on le relit de près un moment pour que la case suive sans attendre.
	trackHurryInterval = 200 * time.Millisecond
	trackHurryTime     = 2 * time.Second
	// La tablette fait avancer seule la position d'un morceau qui joue. Tant que celle du
	// lecteur ne s'en écarte pas plus que ceci, rien n'est rediffusé.
	trackDrift = 1500 * time.Millisecond
	maxPlayers = 8
)

// Track décrit le morceau en lecture.
type Track struct {
	Found   bool   `json:"found"` // un lecteur s'annonce à Windows
	Playing bool   `json:"playing"`
	Title   string `json:"title"`
	Artist  string `json:"artist"`
	// Picture est l'empreinte de la vignette : elle change avec l'image, pour que la
	// tablette sache quand la redemander. Vide sans vignette.
	Picture string `json:"picture,omitempty"`
	// Position et Duration sont en millisecondes. Duration vaut 0 quand le lecteur
	// n'annonce pas la durée du morceau. Position est celle de l'instant de l'envoi.
	Position int64 `json:"position"`
	Duration int64 `json:"duration"`
	// Seekable : le lecteur accepte qu'on le place ailleurs dans le morceau.
	Seekable bool `json:"seekable,omitempty"`
	// Player est le lecteur que ce morceau décrit, parmi Players : tous ceux qui
	// s'annoncent à Windows, dans l'ordre de leur nom.
	Player  string   `json:"player,omitempty"`
	Players []Player `json:"players,omitempty"`
}

// Player est une application qui annonce une lecture à Windows.
type Player struct {
	ID      string `json:"id"`
	Name    string `json:"name"`
	Playing bool   `json:"playing"`
}

// NowPlaying lit les lecteurs du PC et leur adresse des commandes.
type NowPlaying interface {
	// Current lit le morceau du lecteur voulu et sa vignette (nil s'il n'en a pas). Si
	// ce lecteur n'est pas là, ou si wanted est vide, c'est celui que Windows met en avant.
	Current(wanted string) (Track, []byte, error)
	// Command adresse à un lecteur une commande de la liste des touches multimédia.
	Command(player, action string) error
	// Seek place un lecteur à un endroit du morceau, compté depuis son début.
	Seek(player string, position time.Duration) error
}

var errPlayerGone = errors.New("ce lecteur n'est plus là")

// noPlayer tient lieu de lecteur là où Windows n'est pas là pour le dire.
type noPlayer struct{}

func (noPlayer) Current(string) (Track, []byte, error) { return Track{}, nil, nil }
func (noPlayer) Command(string, string) error          { return errPlayerGone }
func (noPlayer) Seek(string, time.Duration) error      { return errPlayerGone }

func pictureMark(picture []byte) string {
	if len(picture) == 0 {
		return ""
	}
	sum := sha256.Sum256(picture)
	return hex.EncodeToString(sum[:6])
}

// playerID donne à un lecteur un identifiant court tiré de celui de son application : la
// tablette désigne un lecteur sans que le nom d'un programme ne circule.
func playerID(source string) string {
	sum := sha256.Sum256([]byte(source))
	return hex.EncodeToString(sum[:6])
}

// playerLabel tire un nom lisible de l'identifiant d'une application, quand Windows n'en
// donne pas de meilleur : « Spotify.exe » devient « Spotify ».
func playerLabel(source string) string {
	name := source
	if cut := strings.LastIndexAny(name, `\/`); cut >= 0 {
		name = name[cut+1:]
	}
	if len(name) > 4 && strings.EqualFold(name[len(name)-4:], ".exe") {
		name = name[:len(name)-4]
	}
	// Un identifiant de paquet ou une suite de chiffres ne dit rien à personne.
	const opaqueLength = 8
	opaque := len(name) >= opaqueLength && !strings.ContainsFunc(name, func(r rune) bool { return (r < '0' || r > '9') && (r < 'A' || r > 'F') })
	if name == "" || opaque || strings.ContainsAny(name, "!_") {
		return "Lecteur"
	}
	return name
}

// sortPlayers range les lecteurs par nom : Windows ne promet aucun ordre, et la tablette
// ne doit pas les voir changer de place d'une lecture à l'autre.
func sortPlayers(players []Player) {
	slices.SortFunc(players, func(a, b Player) int {
		if byName := strings.Compare(strings.ToLower(a.Name), strings.ToLower(b.Name)); byName != 0 {
			return byName
		}
		return strings.Compare(a.ID, b.ID)
	})
}

// playbackPosition rend, en millisecondes, où en est la lecture et la durée du morceau.
// Un lecteur n'annonce sa position que de loin en loin, avec l'heure de l'annonce : tant
// qu'il joue, le temps écoulé depuis s'y ajoute. updated est nul si cette heure manque.
// Sans durée annoncée, les deux valent 0.
func playbackPosition(start, end, position time.Duration, updated, now time.Time, playing bool) (int64, int64) {
	duration := end - start
	if duration <= 0 {
		return 0, 0
	}
	at := position - start
	if playing && !updated.IsZero() && now.After(updated) {
		at += now.Sub(updated)
	}
	return max(0, min(at, duration)).Milliseconds(), duration.Milliseconds()
}

// sameTrack dit si le morceau lu est celui déjà diffusé il y a elapsed : même lecteur, même
// morceau, et une position qui est celle que la tablette calcule de son côté.
func sameTrack(shown, read Track, elapsed time.Duration) bool {
	expected := shown.Position
	if shown.Playing {
		expected += elapsed.Milliseconds()
		if shown.Duration > 0 {
			expected = min(expected, shown.Duration)
		}
	}
	drift := read.Position - expected
	if drift < 0 {
		drift = -drift
	}
	return drift <= trackDrift.Milliseconds() &&
		shown.Found == read.Found && shown.Playing == read.Playing && shown.Title == read.Title && shown.Artist == read.Artist &&
		shown.Picture == read.Picture && shown.Duration == read.Duration && shown.Seekable == read.Seekable && shown.Player == read.Player && slices.Equal(shown.Players, read.Players)
}

// ───────────── Lecteurs de la démonstration ─────────────

type demoSong struct {
	title, artist string
	length        time.Duration
}

// demoDeck est un faux lecteur : ses morceaux, et où il en est.
type demoDeck struct {
	id, name string
	songs    []demoSong
	song     int
	playing  bool
	position time.Duration // où en était la lecture à l'instant since
	since    time.Time
	fixed    bool // comme certains lecteurs, il ne se laisse pas placer ailleurs dans le morceau
}

func (d *demoDeck) at(now time.Time) time.Duration {
	if !d.playing {
		return d.position
	}
	return (d.position + now.Sub(d.since)) % d.songs[d.song].length
}

func (d *demoDeck) press(key string, now time.Time) {
	switch key {
	case mediaPlayPause:
		d.position, d.since, d.playing = d.at(now), now, !d.playing
	case mediaStop:
		d.position, d.playing = 0, false
	case mediaNext:
		d.song, d.position, d.since = (d.song+1)%len(d.songs), 0, now
	case mediaPrevious:
		d.song, d.position, d.since = (d.song+len(d.songs)-1)%len(d.songs), 0, now
	}
}

// demoPlayer simule deux lecteurs ouverts à la fois : de la musique, qui joue, et une vidéo
// en pause dans un navigateur. Les touches multimédia de la démo vont au premier, celui
// que Windows mettrait en avant.
type demoPlayer struct {
	mu    sync.Mutex
	decks []*demoDeck
}

func newDemoPlayer() *demoPlayer {
	return &demoPlayer{decks: []*demoDeck{
		{id: playerID("demo:musique"), name: "Musique", playing: true, since: time.Now(), songs: []demoSong{
			{"Nuit blanche", "Les Démonstrateurs", 3*time.Minute + 34*time.Second},
			{"Le grand ruban", "Orchestre du simulateur", 4*time.Minute + 12*time.Second},
		}},
		{id: playerID("demo:navigateur"), name: "Navigateur", fixed: true, position: 2*time.Minute + 5*time.Second, songs: []demoSong{
			{"Concert au studio", "Chaîne de démonstration", 12*time.Minute + 40*time.Second},
		}},
	}}
}

func (d *demoPlayer) Current(wanted string) (Track, []byte, error) {
	d.mu.Lock()
	defer d.mu.Unlock()
	shown, players := 0, make([]Player, 0, len(d.decks))
	for index, deck := range d.decks {
		players = append(players, Player{ID: deck.id, Name: deck.name, Playing: deck.playing})
		if deck.id == wanted {
			shown = index
		}
	}
	sortPlayers(players)
	deck := d.decks[shown]
	song := deck.songs[deck.song]
	track := Track{
		Found: true, Playing: deck.playing, Title: song.title, Artist: song.artist,
		Position: deck.at(time.Now()).Milliseconds(), Duration: song.length.Milliseconds(), Seekable: !deck.fixed, Player: deck.id, Players: players,
	}
	picture, err := demoIcon(demoIconColors[(2*shown+deck.song+3)%len(demoIconColors)])
	return track, picture, err
}

// press fait réagir le premier faux lecteur à une touche multimédia.
func (d *demoPlayer) press(key string) {
	d.mu.Lock()
	defer d.mu.Unlock()
	d.decks[0].press(key, time.Now())
}

func (d *demoPlayer) Command(player, action string) error {
	d.mu.Lock()
	defer d.mu.Unlock()
	for _, deck := range d.decks {
		if deck.id == player {
			deck.press(action, time.Now())
			return nil
		}
	}
	return errPlayerGone
}

func (d *demoPlayer) Seek(player string, position time.Duration) error {
	d.mu.Lock()
	defer d.mu.Unlock()
	for _, deck := range d.decks {
		if deck.id == player && !deck.fixed {
			deck.position, deck.since = min(position, deck.songs[deck.song].length), time.Now()
			return nil
		}
	}
	return errPlayerGone
}

// ───────────── Suivi par le mixeur ─────────────

// FollowPlayer relit le morceau en cours à intervalle régulier, tant qu'une interface
// regarde, et le diffuse quand il change. La lecture se fait hors de la boucle du mixeur :
// Windows peut y mettre un moment.
func (h *Hub) FollowPlayer(ctx context.Context, player NowPlaying, every time.Duration) {
	failed := false
	var hurryUntil time.Time
	for {
		wait := every
		if time.Now().Before(hurryUntil) {
			wait = min(every, trackHurryInterval)
		}
		select {
		case <-ctx.Done():
			return
		case <-h.trackPoke:
			hurryUntil = time.Now().Add(trackHurryTime)
			continue
		case <-time.After(wait):
		}
		watched, wanted := false, ""
		if h.do(ctx, func() error { watched, wanted = len(h.subscribers) > 0, h.wantedPlayer; return nil }) != nil || !watched {
			continue
		}
		track, picture, err := player.Current(wanted)
		if err != nil {
			if !failed {
				log.Printf("morceau en cours illisible : %v", err)
			}
			failed = true
			continue
		}
		failed = false
		track.Picture = pictureMark(picture)
		read := time.Now()
		_ = h.do(ctx, func() error {
			// Le lecteur choisi n'est plus là : Windows a repris la main, le choix est oublié.
			if wanted != "" && track.Player != wanted && h.wantedPlayer == wanted {
				h.wantedPlayer = ""
			}
			if !sameTrack(h.track, track, read.Sub(h.trackAt)) {
				h.track, h.picture, h.trackAt = track, picture, read
				h.broadcast(event("playing", track))
			}
			return nil
		})
	}
}

// trackNow rend le dernier morceau diffusé, à sa position de maintenant : une interface
// qui arrive ne part pas d'une position vieille de plusieurs minutes.
func (h *Hub) trackNow() Track {
	track := h.track
	if track.Playing && track.Duration > 0 {
		track.Position = min(track.Position+time.Since(h.trackAt).Milliseconds(), track.Duration)
	}
	return track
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

// rereadTrack fait relire le lecteur sans attendre le prochain passage : la case « morceau
// en cours » suit aussitôt ce qu'on vient de lui demander.
func (h *Hub) rereadTrack() {
	select {
	case h.trackPoke <- struct{}{}:
	default: // une relecture rapprochée est déjà demandée
	}
}

// pressMedia presse une touche multimédia du PC : Windows l'adresse au lecteur de son choix.
func (h *Hub) pressMedia(name string) error {
	if err := h.media.Press(name); err != nil {
		return err
	}
	h.rereadTrack()
	return nil
}

// CommandPlayer adresse une commande au lecteur que montre la case « morceau en cours ».
// Tant qu'aucun lecteur n'est connu, c'est la touche multimédia du clavier qui part.
func (h *Hub) CommandPlayer(ctx context.Context, action string) error {
	if !slices.Contains(mediaKeyNames, action) {
		return invalid(fmt.Errorf("commande de lecture inconnue : %q", action))
	}
	var shown string
	if err := h.do(ctx, func() error { shown = h.track.Player; return nil }); err != nil {
		return err
	}
	if shown == "" {
		return h.pressMedia(action)
	}
	// Hors de la boucle du mixeur : Windows peut mettre un moment à joindre le lecteur.
	if err := h.player.Command(shown, action); err != nil {
		return invalid(err)
	}
	h.rereadTrack()
	return nil
}

// SeekPlayer place le lecteur montré à un endroit du morceau, en millisecondes depuis son
// début. La demande ne vaut que pour un lecteur qui l'accepte, et dans la durée annoncée.
func (h *Hub) SeekPlayer(ctx context.Context, position int64) error {
	var shown Track
	if err := h.do(ctx, func() error { shown = h.track; return nil }); err != nil {
		return err
	}
	switch {
	case shown.Player == "" || !shown.Seekable || shown.Duration <= 0:
		return invalid(errors.New("ce lecteur ne se laisse pas placer ailleurs dans le morceau"))
	case position < 0 || position > shown.Duration:
		return invalid(fmt.Errorf("position hors du morceau : %d ms", position))
	}
	// Hors de la boucle du mixeur : Windows peut mettre un moment à joindre le lecteur.
	if err := h.player.Seek(shown.Player, time.Duration(position)*time.Millisecond); err != nil {
		return invalid(err)
	}
	h.rereadTrack()
	return nil
}

// ChoosePlayer fait montrer et commander un autre lecteur, parmi ceux qui s'annoncent.
func (h *Hub) ChoosePlayer(ctx context.Context, player string) error {
	err := h.do(ctx, func() error {
		if !slices.ContainsFunc(h.track.Players, func(known Player) bool { return known.ID == player }) {
			return invalid(errPlayerGone)
		}
		h.wantedPlayer = player
		return nil
	})
	if err == nil {
		h.rereadTrack()
	}
	return err
}
