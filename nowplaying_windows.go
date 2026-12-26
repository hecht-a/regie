//go:build windows

package main

import (
	"errors"
	"fmt"
	"runtime"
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
	asyncInfoGetStatus    = 7 // IAsyncInfo
	asyncInfoGetErrorCode = 8
	asyncInfoCancel       = 9
	asyncOperationResults = 8 // IAsyncOperation<T>.GetResults

	managerStaticsRequestAsync = 6 // IGlobalSystemMediaTransportControlsSessionManagerStatics
	managerGetCurrentSession   = 6 // IGlobalSystemMediaTransportControlsSessionManager
	managerGetSessions         = 7
	sessionSourceAppID         = 6 // IGlobalSystemMediaTransportControlsSession
	sessionTryGetMediaProps    = 7
	sessionGetPlaybackInfo     = 9
	playbackInfoGetStatus      = 7  // IGlobalSystemMediaTransportControlsSessionPlaybackInfo
	mediaPropsTitle            = 6  // IGlobalSystemMediaTransportControlsSessionMediaProperties
	mediaPropsArtist           = 9  //
	mediaPropsThumbnail        = 15 //
	streamReferenceOpenRead    = 6  // IRandomAccessStreamReference.OpenReadAsync
	vectorViewGetSize          = 7  // IVectorView<T>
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
	progress := operation.query(&iidAsyncInfo)
	if progress == nil {
		return nil, errors.New("l'opération de Windows ne se laisse pas suivre")
	}
	defer progress.release()
	for deadline := time.Now().Add(asyncWait); ; time.Sleep(asyncPollEvery) {
		var status int32
		if code := progress.call(asyncInfoGetStatus, uintptr(unsafe.Pointer(&status))); code < 0 {
			return nil, windowsError("état de l'opération", code)
		}
		if status == asyncCompleted {
			var result *comObject
			if code := operation.call(asyncOperationResults, uintptr(unsafe.Pointer(&result))); code < 0 {
				return nil, windowsError("résultat de l'opération", code)
			}
			return result, nil
		}
		if status != asyncStarted { // annulée ou en erreur
			var code int32
			progress.call(asyncInfoGetErrorCode, uintptr(unsafe.Pointer(&code)))
			return nil, windowsError("opération échouée", code)
		}
		if time.Now().After(deadline) {
			progress.call(asyncInfoCancel)
			return nil, errors.New("Windows n'a pas répondu à temps")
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
	title     string
	artist    string
	source    string // identifiant de l'application (« AppUserModelId »)
	thumbnail []byte // image telle que l'application la fournit (PNG, JPEG…), nil sans vignette
}

// Les lectures passent toutes par un seul fil réservé, initialisé une fois pour la vie du
// programme, qui garde le gestionnaire de Windows : en redemander un à chaque lecture
// coûte environ 3 Kio de mémoire jamais rendue (mesuré), et un fil « apartment-threaded »
// comme celui de onShellThread n'obtient pas la vignette.
var (
	mediaStart sync.Once
	mediaAsks  chan chan mediaAnswer
)

type mediaAnswer struct {
	current playingInfo
	err     error
}

// nowPlaying dit ce qui est en lecture sur le PC ; found reste faux si rien ne l'est.
func nowPlaying() (playingInfo, error) {
	mediaStart.Do(func() {
		mediaAsks = make(chan chan mediaAnswer)
		go serveNowPlaying()
	})
	ask := make(chan mediaAnswer, 1)
	mediaAsks <- ask
	answer := <-ask
	return answer.current, answer.err
}

func serveNowPlaying() {
	runtime.LockOSThread() // jamais rendu : WinRT y reste initialisé
	unavailable := combase.Load()
	if unavailable == nil {
		const multiThreaded = 1 // les opérations asynchrones s'y terminent sans boucle de messages
		roInitialize.Call(multiThreaded)
	}
	var manager *comObject
	for ask := range mediaAsks {
		var answer mediaAnswer
		if unavailable != nil {
			ask <- mediaAnswer{err: fmt.Errorf("WinRT est absent de ce Windows : %w", unavailable)}
			continue
		}
		if manager == nil {
			manager, answer.err = mediaManager()
		}
		if manager != nil {
			if answer.current, answer.err = readNowPlaying(manager); answer.err != nil {
				manager.release() // gestionnaire peut-être périmé : le prochain appel en redemande un
				manager = nil
			}
		}
		ask <- answer
	}
}

func readNowPlaying(manager *comObject) (playingInfo, error) {
	var session *comObject
	if code := manager.call(managerGetCurrentSession, uintptr(unsafe.Pointer(&session))); code < 0 {
		return playingInfo{}, windowsError("session de lecture courante", code)
	}
	if session == nil {
		return playingInfo{}, nil
	}
	defer session.release()
	current := playingInfo{found: true, state: sessionState(session), source: session.text(sessionSourceAppID)}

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

// systemPlayer lit le morceau en cours auprès de Windows.
type systemPlayer struct{}

func newPlayer() NowPlaying { return systemPlayer{} }

func (systemPlayer) Current() (Track, []byte, error) {
	current, err := nowPlaying()
	if err != nil {
		return Track{}, nil, err
	}
	return Track{Found: current.found, Playing: current.state == playbackPlaying, Title: current.title, Artist: current.artist}, current.thumbnail, nil
}
