//go:build windows

package main

import (
	"errors"
	"fmt"
	"runtime"
	"slices"
	"sync"
	"syscall"
	"time"
	"unicode/utf16"
	"unsafe"
)

// Le morceau en lecture sur le PC, lu par l'interface WinRT de Windows
// (Windows.Media.Control, celle de la bulle de volume), appelée à la main : tables de
// méthodes et identifiants en octets, sans cgo ni dépendance.

var (
	combase                   = syscall.NewLazyDLL("combase.dll")
	roInitialize              = combase.NewProc("RoInitialize")
	roUninitialize            = combase.NewProc("RoUninitialize")
	roGetActivationFactory    = combase.NewProc("RoGetActivationFactory")
	windowsCreateString       = combase.NewProc("WindowsCreateString")
	windowsDeleteString       = combase.NewProc("WindowsDeleteString")
	windowsGetStringRawBuffer = combase.NewProc("WindowsGetStringRawBuffer")

	shcore                             = syscall.NewLazyDLL("shcore.dll")
	createStreamOverRandomAccessStream = shcore.NewProc("CreateStreamOverRandomAccessStream")
)

// Rangs dans les tables de méthodes. Une interface WinRT commence par les trois
// méthodes de IUnknown puis les trois de IInspectable : les siennes partent du rang 6.
const (
	comAddRef = 1 // rang de AddRef, commun à tous les objets COM

	asyncInfoGetStatus    = 7 // IAsyncInfo
	asyncInfoGetErrorCode = 8
	asyncInfoCancel       = 9
	asyncOperationResults = 8 // IAsyncOperation<T>.GetResults

	managerStaticsRequestAsync = 6 // IGlobalSystemMediaTransportControlsSessionManagerStatics
	managerGetCurrentSession   = 6 // IGlobalSystemMediaTransportControlsSessionManager
	managerGetSessions         = 7
	sessionSourceAppID         = 6 // IGlobalSystemMediaTransportControlsSession
	sessionTryGetMediaProps    = 7
	sessionGetTimeline         = 8
	sessionGetPlaybackInfo     = 9
	sessionTryPlay             = 10 // rend, comme les suivantes, une opération à résultat oui ou non
	sessionTryPause            = 11
	sessionTryStop             = 12
	sessionTrySkipNext         = 16
	sessionTrySkipPrevious     = 17
	sessionTryTogglePlayPause  = 20
	sessionTryChangePosition   = 24 // reçoit la position voulue, en centaines de nanosecondes
	timelineGetStart           = 6  // IGlobalSystemMediaTransportControlsSessionTimelineProperties
	timelineGetEnd             = 7
	timelineGetPosition        = 10
	timelineGetLastUpdated     = 11
	playbackInfoGetControls    = 6  // IGlobalSystemMediaTransportControlsSessionPlaybackInfo
	playbackInfoGetStatus      = 7  //
	controlsPositionEnabled    = 20 // IGlobalSystemMediaTransportControlsSessionPlaybackControls
	mediaPropsTitle            = 6  // IGlobalSystemMediaTransportControlsSessionMediaProperties
	mediaPropsArtist           = 9  //
	mediaPropsThumbnail        = 15 //
	streamReferenceOpenRead    = 6  // IRandomAccessStreamReference.OpenReadAsync
	vectorViewGetAt            = 6  // IVectorView<T>
	vectorViewGetSize          = 7  //
	streamRead                 = 3  // IStream (COM classique : pas de IInspectable)
)

const mediaManagerClass = "Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager"

var (
	iidAsyncInfo      = comGUID("00000036-0000-0000-C000-000000000046")
	iidManagerStatics = comGUID("2050C4EE-11A0-57DE-AED7-C97C70338245")
	iidStream         = comGUID("0000000C-0000-0000-C000-000000000046")
)

// text lit une propriété de type chaîne (HSTRING) ; vide si Windows la refuse.
func (o *comObject) text(method int) string {
	var handle uintptr
	if o.call(method, uintptr(unsafe.Pointer(&handle))) < 0 {
		return ""
	}
	defer windowsDeleteString.Call(handle)
	var length uint32
	buffer, _, _ := windowsGetStringRawBuffer.Call(handle, uintptr(unsafe.Pointer(&length)))
	if buffer == 0 || length == 0 {
		return ""
	}
	// La mémoire appartient à Windows, hors du tas de Go : relire l'adresse telle quelle
	// est sûr, et « go vet » refuse la conversion directe d'un entier en pointeur.
	characters := unsafe.Slice(*(**uint16)(unsafe.Pointer(&buffer)), length)
	return string(utf16.Decode(characters))
}

func windowsError(step string, code int32) error {
	return fmt.Errorf("%s : erreur Windows 0x%08X", step, uint32(code))
}

const (
	asyncStarted   = 0
	asyncCompleted = 1
	asyncWait      = 3 * time.Second
	asyncPollEvery = 2 * time.Millisecond
)

// await attend la fin d'une opération asynchrone WinRT en relisant son état, puis rend
// son résultat (un objet, nil si l'opération n'en rend pas). Aucun gestionnaire
// d'achèvement : rien que Windows ait à rappeler dans le programme.
func await(operation *comObject) (*comObject, error) {
	if err := finish(operation); err != nil {
		return nil, err
	}
	var result *comObject
	if code := operation.call(asyncOperationResults, uintptr(unsafe.Pointer(&result))); code < 0 {
		return nil, windowsError("résultat de l'opération", code)
	}
	return result, nil
}

// awaitAnswer attend une opération dont le résultat est un oui ou un non.
func awaitAnswer(operation *comObject) (bool, error) {
	if err := finish(operation); err != nil {
		return false, err
	}
	var answer uint8
	if code := operation.call(asyncOperationResults, uintptr(unsafe.Pointer(&answer))); code < 0 {
		return false, windowsError("résultat de l'opération", code)
	}
	return answer != 0, nil
}

// finish attend qu'une opération asynchrone soit terminée.
func finish(operation *comObject) error {
	progress := operation.query(&iidAsyncInfo)
	if progress == nil {
		return errors.New("l'opération de Windows ne se laisse pas suivre")
	}
	defer progress.release()
	for deadline := time.Now().Add(asyncWait); ; time.Sleep(asyncPollEvery) {
		var status int32
		if code := progress.call(asyncInfoGetStatus, uintptr(unsafe.Pointer(&status))); code < 0 {
			return windowsError("état de l'opération", code)
		}
		if status == asyncCompleted {
			return nil
		}
		if status != asyncStarted { // annulée ou en erreur
			var code int32
			progress.call(asyncInfoGetErrorCode, uintptr(unsafe.Pointer(&code)))
			return windowsError("opération échouée", code)
		}
		if time.Now().After(deadline) {
			progress.call(asyncInfoCancel)
			return errors.New("Windows n'a pas répondu à temps")
		}
	}
}

// newHString fabrique une chaîne WinRT (HSTRING), à rendre par WindowsDeleteString.
func newHString(text string) (uintptr, error) {
	characters, err := syscall.UTF16FromString(text)
	if err != nil {
		return 0, err
	}
	var handle uintptr
	if code, _, _ := windowsCreateString.Call(uintptr(unsafe.Pointer(&characters[0])), uintptr(len(characters)-1), uintptr(unsafe.Pointer(&handle))); int32(code) < 0 {
		return 0, windowsError("chaîne WinRT", int32(code))
	}
	return handle, nil
}

// activationFactory rend la fabrique d'une classe WinRT, par l'interface demandée ; à
// libérer par l'appelant.
func activationFactory(class string, iid *[16]byte) (*comObject, error) {
	name, err := newHString(class)
	if err != nil {
		return nil, err
	}
	defer windowsDeleteString.Call(name)
	var factory *comObject
	if code, _, _ := roGetActivationFactory.Call(name, uintptr(unsafe.Pointer(iid)), uintptr(unsafe.Pointer(&factory))); int32(code) < 0 {
		return nil, windowsError("classe "+class+" indisponible", int32(code))
	}
	return factory, nil
}

// mediaManager rend le gestionnaire des sessions de lecture du PC
// (IGlobalSystemMediaTransportControlsSessionManager) ; à libérer par l'appelant.
func mediaManager() (*comObject, error) {
	statics, err := activationFactory(mediaManagerClass, &iidManagerStatics)
	if err != nil {
		return nil, err
	}
	defer statics.release()
	var request *comObject
	if code := statics.call(managerStaticsRequestAsync, uintptr(unsafe.Pointer(&request))); code < 0 {
		return nil, windowsError("demande du gestionnaire de lecture", code)
	}
	defer request.release()
	manager, err := await(request)
	if err == nil && manager == nil {
		err = errors.New("Windows n'a rendu aucun gestionnaire de lecture")
	}
	return manager, err
}

// playbackState reprend GlobalSystemMediaTransportControlsSessionPlaybackStatus.
type playbackState int32

const (
	playbackClosed playbackState = iota
	playbackOpened
	playbackChanging
	playbackStopped
	playbackPlaying
	playbackPaused
	playbackUnknown playbackState = -1
)

// playingInfo décrit ce qui est en lecture sur le PC.
type playingInfo struct {
	found     bool // une application déclare une lecture à Windows
	state     playbackState
	seekable  bool // le lecteur accepte d'être placé ailleurs dans le morceau
	title     string
	artist    string
	source    string // identifiant de l'application (« AppUserModelId »)
	thumbnail []byte // image telle que l'application la fournit (PNG, JPEG…), nil sans vignette
	// Chronologie annoncée par le lecteur ; tout reste nul s'il n'en annonce pas.
	start, end, position time.Duration
	updated              time.Time // quand le lecteur a annoncé cette position
	players              []playerSeen
}

// playerSeen est un lecteur de la liste de Windows.
type playerSeen struct {
	source  string
	playing bool
}

// Tout ce qui touche aux lecteurs passe par un seul fil réservé, initialisé une fois pour
// la vie du programme, qui garde le gestionnaire de Windows : en redemander un à chaque
// lecture coûte environ 3 Kio de mémoire jamais rendue (mesuré), et un fil
// « apartment-threaded » comme celui de onShellThread n'obtient pas la vignette.
var (
	mediaStart sync.Once
	mediaAsks  chan mediaAsk
)

type mediaAsk struct {
	work func(manager *comObject) error
	done chan error
}

// onMediaThread fait travailler le fil des lecteurs avec le gestionnaire de Windows. Une
// erreur rendue par work fait redemander un gestionnaire au prochain appel.
func onMediaThread(work func(manager *comObject) error) error {
	mediaStart.Do(func() {
		mediaAsks = make(chan mediaAsk)
		go serveMediaThread()
	})
	ask := mediaAsk{work: work, done: make(chan error, 1)}
	mediaAsks <- ask
	return <-ask.done
}

func serveMediaThread() {
	runtime.LockOSThread() // jamais rendu : WinRT y reste initialisé
	unavailable := combase.Load()
	if unavailable == nil {
		const multiThreaded = 1 // les opérations asynchrones s'y terminent sans boucle de messages
		roInitialize.Call(multiThreaded)
	}
	var manager *comObject
	for ask := range mediaAsks {
		if unavailable != nil {
			ask.done <- fmt.Errorf("WinRT est absent de ce Windows : %w", unavailable)
			continue
		}
		var err error
		if manager == nil {
			manager, err = mediaManager()
		}
		if manager != nil {
			if err = ask.work(manager); err != nil {
				manager.release() // gestionnaire peut-être périmé : le prochain appel en redemande un
				manager = nil
			}
		}
		ask.done <- err
	}
}

// nowPlaying dit ce qui est en lecture sur le PC, pour le lecteur voulu s'il est là et
// sinon pour celui que Windows met en avant ; found reste faux si rien ne l'est.
func nowPlaying(wanted string) (playingInfo, error) {
	var current playingInfo
	err := onMediaThread(func(manager *comObject) error {
		var err error
		current, err = readNowPlaying(manager, wanted)
		return err
	})
	return current, err
}

// eachSession passe en revue les lecteurs qui s'annoncent à Windows, une fois par
// application ; visit rend faux pour arrêter là. La session n'est valable que le temps
// de la visite.
func eachSession(manager *comObject, visit func(session *comObject, source string) bool) {
	var sessions *comObject
	if manager.call(managerGetSessions, uintptr(unsafe.Pointer(&sessions))) < 0 || sessions == nil {
		return
	}
	defer sessions.release()
	var size uint32
	if sessions.call(vectorViewGetSize, uintptr(unsafe.Pointer(&size))) < 0 {
		return
	}
	var seen []string
	for position := uint32(0); position < size && len(seen) < maxPlayers; position++ {
		var session *comObject
		if sessions.call(vectorViewGetAt, uintptr(position), uintptr(unsafe.Pointer(&session))) < 0 || session == nil {
			continue
		}
		source := session.text(sessionSourceAppID)
		proceed := true
		if source != "" && !slices.Contains(seen, source) {
			seen = append(seen, source)
			proceed = visit(session, source)
		}
		session.release()
		if !proceed {
			return
		}
	}
}

func readNowPlaying(manager *comObject, wanted string) (playingInfo, error) {
	var session *comObject
	if code := manager.call(managerGetCurrentSession, uintptr(unsafe.Pointer(&session))); code < 0 {
		return playingInfo{}, windowsError("session de lecture courante", code)
	}
	if session == nil {
		return playingInfo{}, nil
	}
	defer func() { session.release() }()
	current := playingInfo{found: true}
	eachSession(manager, func(other *comObject, source string) bool {
		current.players = append(current.players, playerSeen{source: source, playing: sessionState(other) == playbackPlaying})
		// Le lecteur voulu est là : c'est lui qu'on lit, pas celui que Windows met en avant.
		if wanted != "" && playerID(source) == wanted {
			other.call(comAddRef)
			session.release()
			session = other
		}
		return true
	})
	current.state, current.source = sessionState(session), session.text(sessionSourceAppID)
	current.seekable = sessionSeeks(session)
	current.readTimeline(session)

	var reading *comObject
	if code := session.call(sessionTryGetMediaProps, uintptr(unsafe.Pointer(&reading))); code < 0 {
		return current, windowsError("demande du morceau", code)
	}
	defer reading.release()
	properties, err := await(reading)
	if err != nil || properties == nil {
		return current, err
	}
	defer properties.release()
	current.title = properties.text(mediaPropsTitle)
	current.artist = properties.text(mediaPropsArtist)
	current.thumbnail = thumbnail(properties)
	return current, nil
}

const (
	ticksPerSecond = 10_000_000 // WinRT compte les durées et les dates en centaines de nanosecondes
	// Une date WinRT part du 1er janvier 1601 : ce qui la sépare de celle d'Unix, en secondes.
	secondsFrom1601To1970 = 11_644_473_600
)

func ticksDuration(ticks int64) time.Duration {
	return time.Duration(ticks) * (time.Second / ticksPerSecond)
}

// readTimeline lit où en est le morceau ; rien ne change si le lecteur ne l'annonce pas.
func (current *playingInfo) readTimeline(session *comObject) {
	var timeline *comObject
	if session.call(sessionGetTimeline, uintptr(unsafe.Pointer(&timeline))) < 0 || timeline == nil {
		return
	}
	defer timeline.release()
	var start, end, position, updated int64
	for method, value := range map[int]*int64{timelineGetStart: &start, timelineGetEnd: &end, timelineGetPosition: &position, timelineGetLastUpdated: &updated} {
		if timeline.call(method, uintptr(unsafe.Pointer(value))) < 0 {
			return
		}
	}
	current.start, current.end, current.position = ticksDuration(start), ticksDuration(end), ticksDuration(position)
	if seconds := updated/ticksPerSecond - secondsFrom1601To1970; seconds > 0 {
		current.updated = time.Unix(seconds, updated%ticksPerSecond*(int64(time.Second)/ticksPerSecond))
	}
}

// Commandes qu'on adresse à un lecteur, par nom de touche multimédia.
var sessionCommands = map[string]int{
	mediaPlayPause: sessionTryTogglePlayPause,
	mediaStop:      sessionTryStop,
	mediaNext:      sessionTrySkipNext,
	mediaPrevious:  sessionTrySkipPrevious,
}

// commandSession adresse une commande au lecteur désigné, et à lui seul.
func commandSession(player, action string) error {
	method, known := sessionCommands[action]
	if !known {
		return fmt.Errorf("commande de lecture inconnue : %q", action)
	}
	return askSession(player, func(session *comObject, operation **comObject) int32 {
		return session.call(method, uintptr(unsafe.Pointer(operation)))
	})
}

// seekSession place le lecteur désigné à un endroit du morceau, compté depuis son début.
func seekSession(player string, position time.Duration) error {
	return askSession(player, func(session *comObject, operation **comObject) int32 {
		// Le lecteur compte depuis le début de sa propre chronologie, qui n'est pas toujours zéro.
		var timeline *comObject
		var start int64
		if session.call(sessionGetTimeline, uintptr(unsafe.Pointer(&timeline))) >= 0 && timeline != nil {
			timeline.call(timelineGetStart, uintptr(unsafe.Pointer(&start)))
			timeline.release()
		}
		ticks := start + int64(position/(time.Second/ticksPerSecond))
		return session.call(sessionTryChangePosition, uintptr(ticks), uintptr(unsafe.Pointer(operation)))
	})
}

// askSession adresse au lecteur désigné, et à lui seul, une demande qu'il accepte ou refuse.
func askSession(player string, ask func(session *comObject, operation **comObject) int32) error {
	// Un lecteur absent ou qui refuse n'est pas une panne de Windows : le gestionnaire reste.
	refusal := errPlayerGone
	err := onMediaThread(func(manager *comObject) error {
		var failure error
		eachSession(manager, func(session *comObject, source string) bool {
			if playerID(source) != player {
				return true
			}
			var operation *comObject
			if code := ask(session, &operation); code < 0 || operation == nil {
				failure = windowsError("commande au lecteur", code)
				return false
			}
			defer operation.release()
			accepted, err := awaitAnswer(operation)
			switch {
			case err != nil:
				failure = err
			case accepted:
				refusal = nil
			default:
				refusal = errors.New("le lecteur a refusé la commande")
			}
			return false
		})
		return failure
	})
	if err != nil {
		return err
	}
	return refusal
}

func sessionState(session *comObject) playbackState {
	var playback *comObject
	if session.call(sessionGetPlaybackInfo, uintptr(unsafe.Pointer(&playback))) < 0 || playback == nil {
		return playbackUnknown
	}
	defer playback.release()
	state := playbackUnknown
	if playback.call(playbackInfoGetStatus, uintptr(unsafe.Pointer(&state))) < 0 {
		return playbackUnknown
	}
	return state
}

// sessionSeeks dit si le lecteur accepte d'être placé ailleurs dans le morceau.
func sessionSeeks(session *comObject) bool {
	var playback *comObject
	if session.call(sessionGetPlaybackInfo, uintptr(unsafe.Pointer(&playback))) < 0 || playback == nil {
		return false
	}
	defer playback.release()
	var controls *comObject
	if playback.call(playbackInfoGetControls, uintptr(unsafe.Pointer(&controls))) < 0 || controls == nil {
		return false
	}
	defer controls.release()
	var enabled uint8
	return controls.call(controlsPositionEnabled, uintptr(unsafe.Pointer(&enabled))) >= 0 && enabled != 0
}

const (
	thumbnailChunk = 32 << 10
	thumbnailLimit = 8 << 20 // au-delà, ce n'est plus une vignette
)

// thumbnail rend l'image du morceau ; nil s'il n'y en a pas ou si elle ne se lit pas :
// la vignette n'est jamais une raison d'échouer.
func thumbnail(properties *comObject) []byte {
	var reference *comObject // IRandomAccessStreamReference
	if properties.call(mediaPropsThumbnail, uintptr(unsafe.Pointer(&reference))) < 0 || reference == nil {
		return nil
	}
	defer reference.release()
	var opening *comObject
	if reference.call(streamReferenceOpenRead, uintptr(unsafe.Pointer(&opening))) < 0 || opening == nil {
		return nil
	}
	defer opening.release()
	content, err := await(opening) // IRandomAccessStreamWithContentType
	if err != nil || content == nil {
		return nil
	}
	defer content.release()
	// Windows habille lui-même le flux WinRT en IStream classique : une simple lecture
	// par blocs, au lieu de IInputStream.ReadAsync et de ses tampons IBuffer.
	var stream *comObject
	if code, _, _ := createStreamOverRandomAccessStream.Call(uintptr(unsafe.Pointer(content)), uintptr(unsafe.Pointer(&iidStream)), uintptr(unsafe.Pointer(&stream))); int32(code) < 0 || stream == nil {
		return nil
	}
	defer stream.release()
	var picture []byte
	for chunk := make([]byte, thumbnailChunk); len(picture) < thumbnailLimit; {
		var read uint32
		code := stream.call(streamRead, uintptr(unsafe.Pointer(&chunk[0])), uintptr(len(chunk)), uintptr(unsafe.Pointer(&read)))
		if code < 0 || read == 0 {
			break
		}
		picture = append(picture, chunk[:read]...)
	}
	return picture
}

// systemPlayer lit les lecteurs auprès de Windows et leur adresse des commandes.
type systemPlayer struct {
	mu    sync.Mutex
	names map[string]string // nom affiché de chaque application déjà rencontrée
}

func newPlayer() NowPlaying { return &systemPlayer{names: map[string]string{}} }

func (p *systemPlayer) Current(wanted string) (Track, []byte, error) {
	current, err := nowPlaying(wanted)
	if err != nil || !current.found {
		return Track{}, nil, err
	}
	playing := current.state == playbackPlaying
	track := Track{Found: true, Playing: playing, Title: current.title, Artist: current.artist, Player: playerID(current.source)}
	track.Position, track.Duration = playbackPosition(current.start, current.end, current.position, current.updated, time.Now(), playing)
	track.Seekable = current.seekable && track.Duration > 0
	for _, seen := range current.players {
		track.Players = append(track.Players, Player{ID: playerID(seen.source), Name: p.name(seen.source), Playing: seen.playing})
	}
	sortPlayers(track.Players)
	return track, current.thumbnail, nil
}

func (p *systemPlayer) Command(player, action string) error { return commandSession(player, action) }
func (p *systemPlayer) Seek(player string, position time.Duration) error {
	return seekSession(player, position)
}

// name rend le nom sous lequel Windows montre une application, cherché une seule fois.
func (p *systemPlayer) name(source string) string {
	p.mu.Lock()
	defer p.mu.Unlock()
	if name, known := p.names[source]; known {
		return name
	}
	name := appDisplayName(source)
	if name == "" {
		name = playerLabel(source)
	}
	p.names[source] = name
	return name
}

// appDisplayName rend le nom d'une application du menu Démarrer d'après son identifiant ;
// vide si Windows ne la connaît pas sous cet identifiant.
func appDisplayName(id string) string {
	var name string
	_ = onShellThread(func() error {
		var item *comObject
		if code, _, _ := shCreateItemFromParsingName.Call(uintptr(unsafe.Pointer(wide(appsFolderPrefix+id))), 0, uintptr(unsafe.Pointer(&iidShellItem)), uintptr(unsafe.Pointer(&item))); int32(code) < 0 || item == nil {
			return nil
		}
		defer item.release()
		name = shellItemName(item, displayNameNormal)
		return nil
	})
	return name
}
