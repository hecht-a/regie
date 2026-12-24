package main

import (
	"fmt"
	"os"
	"os/exec"
	"syscall"
	"time"
	"unsafe"
)

const (
	runKey        = `Software\Microsoft\Windows\CurrentVersion\Run`
	runValue      = "Regie"
	legacyRun     = "VoicemeeterRemoteWeb" // entrée de démarrage d'avant le renommage
	registryText  = 1                      // REG_SZ
	fileNotFound  = 2                      // ERROR_FILE_NOT_FOUND
	messageBoxInf = 0x40                   // MB_ICONINFORMATION

	restartDelay = 500 * time.Millisecond // laisse partir la réponse à l'interface
)

var (
	advapi32          = syscall.NewLazyDLL("advapi32.dll")
	regSetKeyValue    = advapi32.NewProc("RegSetKeyValueW")
	regDeleteKeyValue = advapi32.NewProc("RegDeleteKeyValueW")
	messageBox        = syscall.NewLazyDLL("user32.dll").NewProc("MessageBoxW")
)

func openBrowser(url string) {
	_ = exec.Command("rundll32", "url.dll,FileProtocolHandler", url).Start()
}

// showMessage affiche une boîte de dialogue : l'exécutable n'a pas de console.
func showMessage(title, text string) {
	titlePointer, _ := syscall.UTF16PtrFromString(title)
	textPointer, _ := syscall.UTF16PtrFromString(text)
	messageBox.Call(0, uintptr(unsafe.Pointer(textPointer)), uintptr(unsafe.Pointer(titlePointer)), messageBoxInf)
}

// installAutostart inscrit l'exécutable dans les programmes lancés à l'ouverture de
// session de l'utilisateur courant (Voicemeeter tourne lui aussi dans cette session).
func installAutostart() error {
	executable, err := os.Executable()
	if err != nil {
		return err
	}
	command, err := syscall.UTF16FromString(fmt.Sprintf(`"%s" --background`, executable))
	if err != nil {
		return err
	}
	key, _ := syscall.UTF16PtrFromString(runKey)
	value, _ := syscall.UTF16PtrFromString(runValue)
	status, _, _ := regSetKeyValue.Call(
		uintptr(syscall.HKEY_CURRENT_USER), uintptr(unsafe.Pointer(key)), uintptr(unsafe.Pointer(value)),
		registryText, uintptr(unsafe.Pointer(&command[0])), uintptr(len(command)*2),
	)
	if status != 0 {
		return fmt.Errorf("inscription au démarrage impossible : %w", syscall.Errno(status))
	}
	return removeAutostart(legacyRun) // l'ancienne entrée lancerait l'ancien exécutable
}

func uninstallAutostart() error {
	if err := removeAutostart(legacyRun); err != nil {
		return err
	}
	return removeAutostart(runValue)
}

func removeAutostart(name string) error {
	key, _ := syscall.UTF16PtrFromString(runKey)
	value, _ := syscall.UTF16PtrFromString(name)
	status, _, _ := regDeleteKeyValue.Call(
		uintptr(syscall.HKEY_CURRENT_USER), uintptr(unsafe.Pointer(key)), uintptr(unsafe.Pointer(value)),
	)
	if status != 0 && status != fileNotFound {
		return fmt.Errorf("retrait du démarrage impossible : %w", syscall.Errno(status))
	}
	return nil
}

// newRestart renvoie de quoi relancer le programme après une mise à jour : la nouvelle
// version démarre tout de suite, l'ancienne s'arrête juste après avoir répondu.
func newRestart(executable string, stop func()) func() error {
	return func() error {
		if err := exec.Command(executable, "--background", "--after-update").Start(); err != nil {
			return err
		}
		time.AfterFunc(restartDelay, stop)
		return nil
	}
}
