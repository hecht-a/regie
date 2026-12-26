//go:build windows

package main

import (
	"encoding/hex"
	"fmt"
	"math"
	"path/filepath"
	"strings"
	"sync"
	"syscall"
	"unsafe"
)

// Le mélangeur de volume de Windows, lu par ses interfaces COM (« Core Audio ») : pour
// chaque sortie audio du PC, la liste des sessions, une par application qui y joue.

var (
	versionDLL             = syscall.NewLazyDLL("version.dll")
	getFileVersionInfoSize = versionDLL.NewProc("GetFileVersionInfoSizeW")
	getFileVersionInfo     = versionDLL.NewProc("GetFileVersionInfoW")
	verQueryValue          = versionDLL.NewProc("VerQueryValueW")
)

// Rangs dans les tables de méthodes des interfaces utilisées.
const (
	deviceEnumeratorEnumEndpoints = 3 // IMMDeviceEnumerator
	deviceCollectionGetCount      = 3 // IMMDeviceCollection
	deviceCollectionItem          = 4
	deviceActivate                = 3 // IMMDevice
	sessionManagerGetEnumerator   = 5 // IAudioSessionManager2
	sessionEnumeratorGetCount     = 3 // IAudioSessionEnumerator
	sessionEnumeratorGetSession   = 4
	sessionControlGetState        = 3  // IAudioSessionControl
	sessionControlGetProcessID    = 14 // IAudioSessionControl2
	sessionControlIsSystemSounds  = 15
	simpleVolumeSetMasterVolume   = 3 // ISimpleAudioVolume
	simpleVolumeGetMasterVolume   = 4
	simpleVolumeSetMute           = 5
	simpleVolumeGetMute           = 6
	meterGetPeakValue             = 3 // IAudioMeterInformation
)

// comGUID met un identifiant COM, écrit comme dans la documentation, dans l'ordre des
// octets que Windows attend : les trois premiers groupes sont à l'envers.
func comGUID(text string) [16]byte {
	raw, err := hex.DecodeString(strings.ReplaceAll(text, "-", ""))
	if err != nil || len(raw) != 16 {
		panic("identifiant COM invalide : " + text) // constantes internes uniquement
	}
	return [16]byte{raw[3], raw[2], raw[1], raw[0], raw[5], raw[4], raw[7], raw[6], raw[8], raw[9], raw[10], raw[11], raw[12], raw[13], raw[14], raw[15]}
}

var (
	clsidDeviceEnumerator = comGUID("BCDE0395-E52F-467C-8E3D-C4579291692E")
	iidDeviceEnumerator   = comGUID("A95664D2-9614-4F35-A746-DE8DB63617E6")
	iidSessionManager2    = comGUID("77AA99A0-1BD6-484F-8BC7-2C654C9A9B6F")
	iidSessionControl2    = comGUID("BFB7FF88-7239-4FC9-8FA2-07C950BE9C6D")
	iidSimpleAudioVolume  = comGUID("87CE5498-68D6-44E5-9215-6DA47EF883D8")
	iidAudioMeter         = comGUID("C02216F6-8C67-4B5B-9D00-D008E73E0064")
)

// comMethodsSpan borne les rangs de méthode qu'on appelle : une table en compte au moins
// autant que le plus haut rang utilisé sur son interface, jamais lu au-delà.
const comMethodsSpan = 32

// comObject est un objet COM : il commence par l'adresse de sa table de méthodes.
type comObject struct {
	methods *[comMethodsSpan]uintptr
}

// Les adresses passées en argument sont celles de variables de l'appelant. La directive
// ci-dessous, la même que sur syscall.SyscallN, oblige Go à garder ces variables en vie
// et à une adresse fixe le temps de l'appel ; sans elle, elles pourraient être déplacées
// avant que Windows n'y écrive.
//
//go:uintptrescapes
func (o *comObject) call(method int, arguments ...uintptr) int32 {
	code, _, _ := syscall.SyscallN(o.methods[method], append([]uintptr{uintptr(unsafe.Pointer(o))}, arguments...)...)
	return int32(code)
}

func (o *comObject) release() {
	if o != nil {
		o.call(comRelease)
	}
}

// query demande une autre interface du même objet ; nil si l'objet ne l'a pas.
func (o *comObject) query(iid *[16]byte) *comObject {
	var other *comObject
	if o.call(comQueryInterface, uintptr(unsafe.Pointer(iid)), uintptr(unsafe.Pointer(&other))) < 0 {
		return nil
	}
	return other
}

// audioSession est une session du mélangeur : une application sur une sortie audio.
type audioSession struct {
	program string     // chemin du programme
	active  bool       // du son passe en ce moment
	peak    float64    // niveau instantané, de 0 à 1
	volume  *comObject // ISimpleAudioVolume, valable le temps de la visite
}

// Le son d'une session s'arrête : elle reste un moment dans le mélangeur, puis expire.
const (
	sessionStateActive  = 1
	sessionStateExpired = 2
)

// eachAudioSession visite les sessions de toutes les sorties audio en service. À appeler
// sur le fil de l'interface de Windows. Les sons du système et les sessions dont Windows
// tait le programme sont laissés de côté.
func eachAudioSession(visit func(session audioSession)) error {
	const allContexts, render, activeDevices = 0x17, 0, 0x1
	var enumerator *comObject
	if code, _, _ := coCreateInstance.Call(uintptr(unsafe.Pointer(&clsidDeviceEnumerator)), 0, allContexts, uintptr(unsafe.Pointer(&iidDeviceEnumerator)), uintptr(unsafe.Pointer(&enumerator))); int32(code) < 0 || enumerator == nil {
		return fmt.Errorf("mélangeur de Windows indisponible (code %#x)", uint32(code))
	}
	defer enumerator.release()
	var devices *comObject
	if code := enumerator.call(deviceEnumeratorEnumEndpoints, render, activeDevices, uintptr(unsafe.Pointer(&devices))); code < 0 || devices == nil {
		return fmt.Errorf("sorties audio illisibles (code %#x)", uint32(code))
	}
	defer devices.release()
	var count uint32
	devices.call(deviceCollectionGetCount, uintptr(unsafe.Pointer(&count)))
	for index := range count {
		var device *comObject
		if devices.call(deviceCollectionItem, uintptr(index), uintptr(unsafe.Pointer(&device))) < 0 || device == nil {
			continue
		}
		visitDeviceSessions(device, visit)
		device.release()
	}
	return nil
}

func visitDeviceSessions(device *comObject, visit func(session audioSession)) {
	const allContexts = 0x17
	var manager *comObject
	if device.call(deviceActivate, uintptr(unsafe.Pointer(&iidSessionManager2)), allContexts, 0, uintptr(unsafe.Pointer(&manager))) < 0 || manager == nil {
		return
	}
	defer manager.release()
	var sessions *comObject
	if manager.call(sessionManagerGetEnumerator, uintptr(unsafe.Pointer(&sessions))) < 0 || sessions == nil {
		return
	}
	defer sessions.release()
	var count int32
	sessions.call(sessionEnumeratorGetCount, uintptr(unsafe.Pointer(&count)))
	for index := range count {
		var control *comObject
		if sessions.call(sessionEnumeratorGetSession, uintptr(index), uintptr(unsafe.Pointer(&control))) < 0 || control == nil {
			continue
		}
		visitSession(control, visit)
		control.release()
	}
}

func visitSession(control *comObject, visit func(session audioSession)) {
	var state int32
	if control.call(sessionControlGetState, uintptr(unsafe.Pointer(&state))) < 0 || state == sessionStateExpired {
		return
	}
	details := control.query(&iidSessionControl2)
	if details == nil {
		return
	}
	defer details.release()
	// S_OK (zéro) désigne la session des sons du système : ce n'est pas une application.
	var processID uint32
	if details.call(sessionControlIsSystemSounds) == 0 || details.call(sessionControlGetProcessID, uintptr(unsafe.Pointer(&processID))) < 0 || processID == 0 {
		return
	}
	program := processProgram(processID)
	if program == "" {
		return
	}
	volume := control.query(&iidSimpleAudioVolume)
	if volume == nil {
		return
	}
	defer volume.release()
	// Le niveau instantané est facultatif : sans lui, la barre de l'application reste vide.
	var peak float32
	if meter := control.query(&iidAudioMeter); meter != nil {
		meter.call(meterGetPeakValue, uintptr(unsafe.Pointer(&peak)))
		meter.release()
	}
	visit(audioSession{program: program, active: state == sessionStateActive, peak: float64(min(1, max(0, peak))), volume: volume})
}

// appSoundID est l'identifiant d'une application : le nom de son programme, en minuscules.
func appSoundID(program string) string { return strings.ToLower(filepath.Base(program)) }

// Voicemeeter joue lui-même sur les sorties du PC : baisser sa session baisserait tout le
// mixage. Il n'est pas une application à régler ici.
func isMixerProgram(id string) bool { return strings.HasPrefix(id, "voicemeeter") }

// sessionMixer lit et règle le mélangeur de volume de Windows.
type sessionMixer struct {
	mu    sync.Mutex
	names map[string]string // nom lisible d'un programme, par chemin
}

func newAppMixer() AppMixer { return &sessionMixer{names: map[string]string{}} }

// Apps regroupe les sessions par programme : une application peut en avoir plusieurs
// (un navigateur, ou la même application sur deux sorties).
func (m *sessionMixer) Apps() ([]AppSound, error) {
	apps := []AppSound{}
	err := onShellThread(func() error {
		return eachAudioSession(func(session audioSession) {
			id := appSoundID(session.program)
			if isMixerProgram(id) {
				return
			}
			var level float32
			var muted int32
			if session.volume.call(simpleVolumeGetMasterVolume, uintptr(unsafe.Pointer(&level))) < 0 || session.volume.call(simpleVolumeGetMute, uintptr(unsafe.Pointer(&muted))) < 0 {
				return
			}
			volume, _ := appVolumeLevel(float64(level))
			for position := range apps {
				if apps[position].ID == id {
					// Le volume affiché est le plus fort ; l'application n'est coupée que si
					// toutes ses sessions le sont.
					apps[position].Volume = max(apps[position].Volume, volume)
					apps[position].Mute = apps[position].Mute && muted != 0
					apps[position].Active = apps[position].Active || session.active
					apps[position].Peak = max(apps[position].Peak, session.peak)
					return
				}
			}
			apps = append(apps, AppSound{ID: id, Name: m.programName(session.program), Volume: volume, Mute: muted != 0, Active: session.active, Peak: session.peak})
		})
	})
	sortAppSounds(apps)
	return apps, err
}

// Set règle toutes les sessions d'une application de la liste en cours.
func (m *sessionMixer) Set(id string, volume float64, mute bool) error {
	found := false
	var failure error
	err := onShellThread(func() error {
		return eachAudioSession(func(session audioSession) {
			if appSoundID(session.program) != id || isMixerProgram(id) {
				return
			}
			found = true
			// Un nombre à virgule se passe par ses bits : Go les place dans le registre voulu.
			if code := session.volume.call(simpleVolumeSetMasterVolume, uintptr(math.Float32bits(float32(volume))), 0); code < 0 {
				failure = fmt.Errorf("Windows refuse ce volume (code %#x)", uint32(code))
			}
			if code := session.volume.call(simpleVolumeSetMute, uintptr(bit(mute)), 0); code < 0 {
				failure = fmt.Errorf("Windows refuse cette coupure (code %#x)", uint32(code))
			}
		})
	})
	switch {
	case err != nil:
		return err
	case !found:
		return ErrAppSilent
	}
	return failure
}

// Icon rend l'icône du programme d'une application de la liste en cours.
func (m *sessionMixer) Icon(id string) ([]byte, error) {
	program := ""
	err := onShellThread(func() error {
		return eachAudioSession(func(session audioSession) {
			if program == "" && appSoundID(session.program) == id && !isMixerProgram(id) {
				program = session.program
			}
		})
	})
	if err != nil {
		return nil, err
	}
	if program == "" {
		return nil, ErrAppSilent
	}
	return shortcutIcon(program)
}

// programName rend le nom lisible d'un programme : celui qu'il déclare lui-même
// (« Google Chrome »), ou à défaut le nom de son fichier sans extension.
func (m *sessionMixer) programName(program string) string {
	m.mu.Lock()
	defer m.mu.Unlock()
	if name, known := m.names[program]; known {
		return name
	}
	name := fileDescription(program)
	if name == "" {
		name = strings.TrimSuffix(filepath.Base(program), filepath.Ext(program))
	}
	m.names[program] = name
	return name
}

// fileDescription lit la description d'un programme dans ses informations de version,
// ou rend une chaîne vide s'il n'en a pas.
func fileDescription(program string) string {
	path := wide(program)
	size, _, _ := getFileVersionInfoSize.Call(uintptr(unsafe.Pointer(path)), 0)
	if size == 0 {
		return ""
	}
	info := make([]byte, size)
	if ok, _, _ := getFileVersionInfo.Call(uintptr(unsafe.Pointer(path)), 0, size, uintptr(unsafe.Pointer(&info[0]))); ok == 0 {
		return ""
	}
	// La description existe par langue : on prend la première que le programme déclare.
	var translation *[2]uint16
	var length uint32
	if ok, _, _ := verQueryValue.Call(uintptr(unsafe.Pointer(&info[0])), uintptr(unsafe.Pointer(wide(`\VarFileInfo\Translation`))), uintptr(unsafe.Pointer(&translation)), uintptr(unsafe.Pointer(&length))); ok == 0 || translation == nil || length < 4 {
		return ""
	}
	key := fmt.Sprintf(`\StringFileInfo\%04x%04x\FileDescription`, translation[0], translation[1])
	var text *uint16
	if ok, _, _ := verQueryValue.Call(uintptr(unsafe.Pointer(&info[0])), uintptr(unsafe.Pointer(wide(key))), uintptr(unsafe.Pointer(&text)), uintptr(unsafe.Pointer(&length))); ok == 0 || text == nil || length == 0 {
		return ""
	}
	return strings.TrimSpace(syscall.UTF16ToString(unsafe.Slice(text, length)))
}
