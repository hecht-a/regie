package main

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"syscall"
	"unsafe"
)

const (
	remoteDLLName = "VoicemeeterRemote64.dll"
	// Clé de désinstallation de Voicemeeter : son UninstallString donne le dossier d'installation.
	uninstallKey     = `SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\VB:Voicemeeter {17359A74-1236-5467}`
	keyWow6432       = 0x0200 // KEY_WOW64_32KEY : Voicemeeter s'enregistre côté 32 bits
	stringBufferSize = 512    // taille fixée par l'API pour GetParameterStringW
	codeNoServer     = -2
)

// dllRemote appelle VoicemeeterRemote64.dll. Aucun flottant n'est passé par valeur :
// les lectures passent par pointeur et les écritures par un script texte.
type dllRemote struct {
	login, logout, kind, dirty, getFloat, getString, getLevel, setParameters *syscall.LazyProc
	setString                                                                *syscall.LazyProc
	inputDevices, inputDevice, outputDevices, outputDevice                   *syscall.LazyProc
	macroDirty, macroStatus                                                  *syscall.LazyProc
}

func openRemote(path string) (Remote, error) {
	if path == "" {
		path = findRemoteDLL()
	}
	dll := syscall.NewLazyDLL(path)
	if err := dll.Load(); err != nil {
		return nil, fmt.Errorf("Voicemeeter est introuvable sur ce PC (%s) : %w", path, err)
	}
	return &dllRemote{
		login:         dll.NewProc("VBVMR_Login"),
		logout:        dll.NewProc("VBVMR_Logout"),
		kind:          dll.NewProc("VBVMR_GetVoicemeeterType"),
		dirty:         dll.NewProc("VBVMR_IsParametersDirty"),
		getFloat:      dll.NewProc("VBVMR_GetParameterFloat"),
		getString:     dll.NewProc("VBVMR_GetParameterStringW"),
		getLevel:      dll.NewProc("VBVMR_GetLevel"),
		setParameters: dll.NewProc("VBVMR_SetParameters"),
		setString:     dll.NewProc("VBVMR_SetParameterStringW"),
		inputDevices:  dll.NewProc("VBVMR_Input_GetDeviceNumber"),
		inputDevice:   dll.NewProc("VBVMR_Input_GetDeviceDescW"),
		outputDevices: dll.NewProc("VBVMR_Output_GetDeviceNumber"),
		outputDevice:  dll.NewProc("VBVMR_Output_GetDeviceDescW"),
		macroDirty:    dll.NewProc("VBVMR_MacroButton_IsDirty"),
		macroStatus:   dll.NewProc("VBVMR_MacroButton_GetStatus"),
	}, nil
}

func findRemoteDLL() string {
	if directory, err := installDirectory(); err == nil {
		return filepath.Join(directory, remoteDLLName)
	}
	return filepath.Join(os.Getenv("ProgramFiles(x86)"), "VB", "Voicemeeter", remoteDLLName)
}

func installDirectory() (string, error) {
	path, err := syscall.UTF16PtrFromString(uninstallKey)
	if err != nil {
		return "", err
	}
	name, err := syscall.UTF16PtrFromString("UninstallString")
	if err != nil {
		return "", err
	}
	for _, access := range []uint32{syscall.KEY_READ | keyWow6432, syscall.KEY_READ} {
		var key syscall.Handle
		if syscall.RegOpenKeyEx(syscall.HKEY_LOCAL_MACHINE, path, 0, access, &key) != nil {
			continue
		}
		var buffer [1024]uint16
		size := uint32(len(buffer) * 2)
		err := syscall.RegQueryValueEx(key, name, nil, nil, (*byte)(unsafe.Pointer(&buffer[0])), &size)
		syscall.RegCloseKey(key)
		if err == nil {
			return filepath.Dir(strings.Trim(syscall.UTF16ToString(buffer[:]), `"`)), nil
		}
	}
	return "", fmt.Errorf("clé de registre de Voicemeeter absente")
}

// result convertit le code de retour (un `long` C) en erreur Go.
func result(function string, code uintptr) error {
	switch value := int32(code); {
	case value == 0:
		return nil
	case value == codeNoServer:
		return ErrNoServer
	default:
		return fmt.Errorf("%s a renvoyé %d", function, value)
	}
}

func (r *dllRemote) Login() error {
	code, _, _ := r.login.Call()
	if int32(code) == 1 { // connecté à l'API, mais Voicemeeter n'est pas encore lancé
		return nil
	}
	return result("VBVMR_Login", code)
}

func (r *dllRemote) Logout() {
	r.logout.Call()
}

func (r *dllRemote) Kind() (Kind, error) {
	var kind int32
	code, _, _ := r.kind.Call(uintptr(unsafe.Pointer(&kind)))
	return Kind(kind), result("VBVMR_GetVoicemeeterType", code)
}

func (r *dllRemote) Dirty() (bool, error) {
	code, _, _ := r.dirty.Call()
	if int32(code) == 1 {
		return true, nil
	}
	return false, result("VBVMR_IsParametersDirty", code)
}

func (r *dllRemote) Float(param string) (float32, error) {
	name, err := syscall.BytePtrFromString(param)
	if err != nil {
		return 0, err
	}
	var value float32
	code, _, _ := r.getFloat.Call(uintptr(unsafe.Pointer(name)), uintptr(unsafe.Pointer(&value)))
	return value, result("VBVMR_GetParameterFloat", code)
}

func (r *dllRemote) String(param string) (string, error) {
	name, err := syscall.BytePtrFromString(param)
	if err != nil {
		return "", err
	}
	var buffer [stringBufferSize + 1]uint16
	code, _, _ := r.getString.Call(uintptr(unsafe.Pointer(name)), uintptr(unsafe.Pointer(&buffer[0])))
	return syscall.UTF16ToString(buffer[:]), result("VBVMR_GetParameterStringW", code)
}

func (r *dllRemote) Level(levelType LevelType, channel int) (float32, error) {
	var value float32
	code, _, _ := r.getLevel.Call(uintptr(levelType), uintptr(channel), uintptr(unsafe.Pointer(&value)))
	return value, result("VBVMR_GetLevel", code)
}

func (r *dllRemote) MacroDirty() (bool, error) {
	code, _, _ := r.macroDirty.Call()
	if int32(code) > 0 { // numéro du dernier bouton modifié
		return true, nil
	}
	return false, result("VBVMR_MacroButton_IsDirty", code)
}

// MacroStatus lit l'état enfoncé ou relâché d'un bouton (mode par défaut de l'API).
func (r *dllRemote) MacroStatus(button int) (bool, error) {
	const pushOrRelease = 0 // VBVMR_MACROBUTTON_MODE_DEFAULT
	var value float32
	code, _, _ := r.macroStatus.Call(uintptr(button), uintptr(unsafe.Pointer(&value)), pushOrRelease)
	return value != 0, result("VBVMR_MacroButton_GetStatus", code)
}

// SetString passe par la fonction qui prend du texte Unicode : dans un script, un nom
// accentué arriverait abîmé, et ses guillemets pourraient en changer le sens.
func (r *dllRemote) SetString(param, value string) error {
	// Une très vieille version de la bibliothèque peut ne pas avoir cette fonction.
	if err := r.setString.Find(); err != nil {
		return fmt.Errorf("ce Voicemeeter ne permet pas d'écrire un nom : %w", err)
	}
	name, err := syscall.BytePtrFromString(param)
	if err != nil {
		return err
	}
	text, err := syscall.UTF16PtrFromString(value)
	if err != nil {
		return err
	}
	code, _, _ := r.setString.Call(uintptr(unsafe.Pointer(name)), uintptr(unsafe.Pointer(text)))
	return result("VBVMR_SetParameterStringW", code)
}

// Types de périphérique de l'API (VBVMR_DEVTYPE_*), et le pilote qui leur correspond.
var deviceDriverNames = map[int32]string{1: driverMME, 3: driverWDM, 4: driverKS, 5: driverASIO}

const deviceNameSize = 512 // l'API demande au moins 256 caractères par nom

// Missing cherche dans la bibliothèque les fonctions dont Régie se sert : une version
// ancienne de Voicemeeter peut ne pas les avoir toutes.
func (r *dllRemote) Missing() []string {
	var absent []string
	for _, function := range []*syscall.LazyProc{
		r.login, r.logout, r.kind, r.dirty, r.getFloat, r.getString, r.getLevel, r.setParameters, r.setString,
		r.inputDevices, r.inputDevice, r.outputDevices, r.outputDevice, r.macroDirty, r.macroStatus,
	} {
		if function.Find() != nil {
			absent = append(absent, function.Name)
		}
	}
	return absent
}

// Devices énumère les périphériques comme le font les menus de Voicemeeter.
func (r *dllRemote) Devices(output bool) ([]Device, error) {
	count, describe := r.inputDevices, r.inputDevice
	if output {
		count, describe = r.outputDevices, r.outputDevice
	}
	if err := errors.Join(count.Find(), describe.Find()); err != nil {
		return nil, fmt.Errorf("ce Voicemeeter ne donne pas la liste des périphériques : %w", err)
	}
	found, _, _ := count.Call()
	if int32(found) < 0 {
		return nil, result("VBVMR_GetDeviceNumber", found)
	}
	devices := make([]Device, 0, int32(found))
	for index := range int(int32(found)) {
		var kind int32
		var name, hardware [deviceNameSize]uint16
		code, _, _ := describe.Call(uintptr(index), uintptr(unsafe.Pointer(&kind)), uintptr(unsafe.Pointer(&name[0])), uintptr(unsafe.Pointer(&hardware[0])))
		if driver, known := deviceDriverNames[kind]; int32(code) == 0 && known {
			devices = append(devices, Device{Driver: driver, Name: syscall.UTF16ToString(name[:])})
		}
	}
	return devices, nil
}

func (r *dllRemote) Run(script string) error {
	text, err := syscall.BytePtrFromString(script)
	if err != nil {
		return err
	}
	code, _, _ := r.setParameters.Call(uintptr(unsafe.Pointer(text)))
	return result("VBVMR_SetParameters", code)
}
