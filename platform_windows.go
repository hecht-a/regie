package main

import (
	"errors"
	"fmt"
	"log"
	"os"
	"os/exec"
	"syscall"
	"time"
	"unsafe"
)

const (
	runKey   = `Software\Microsoft\Windows\CurrentVersion\Run`
	runValue = "Regie"
	// Ce que Windows retient d'un programme de démarrage désactivé dans le Gestionnaire des tâches.
	approvedKey   = `Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run`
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

// registryAutostart inscrit ce programme parmi ceux que Windows lance à l'ouverture de
// session de l'utilisateur courant (Voicemeeter tourne lui aussi dans cette session).
type registryAutostart struct {
	executable string
}

func newAutostart(executable string) Autostart { return registryAutostart{executable: executable} }

func (a registryAutostart) State() (AutostartState, error) {
	entry, err := readAutostart()
	if err != nil {
		return autostartUnknown, err
	}
	return entry.state(a.executable), nil
}

func (a registryAutostart) Set(enabled bool) error {
	if !enabled {
		return uninstallAutostart()
	}
	return writeAutostart(a.executable)
}

func installAutostart() error {
	executable, err := os.Executable()
	if err != nil {
		return err
	}
	return writeAutostart(executable)
}

// writeAutostart inscrit le programme, et lève la désactivation que Windows aurait
// retenue pour lui : qui l'active ici veut qu'il démarre.
func writeAutostart(executable string) error {
	if err := setRunCommand(executable); err != nil {
		return err
	}
	if err := removeRegistryValue(approvedKey, runValue); err != nil {
		return err
	}
	return removeRegistryValue(runKey, legacyRun) // l'ancienne entrée lancerait l'ancien exécutable
}

func setRunCommand(executable string) error {
	command, err := syscall.UTF16FromString(autostartCommand(executable))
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
	return nil
}

func uninstallAutostart() error {
	for _, target := range [][2]string{{runKey, legacyRun}, {runKey, runValue}, {approvedKey, runValue}} {
		if err := removeRegistryValue(target[0], target[1]); err != nil {
			return err
		}
	}
	return nil
}

func removeRegistryValue(path, name string) error {
	key, _ := syscall.UTF16PtrFromString(path)
	value, _ := syscall.UTF16PtrFromString(name)
	status, _, _ := regDeleteKeyValue.Call(
		uintptr(syscall.HKEY_CURRENT_USER), uintptr(unsafe.Pointer(key)), uintptr(unsafe.Pointer(value)),
	)
	if status != 0 && status != fileNotFound {
		return fmt.Errorf("retrait du démarrage impossible : %w", syscall.Errno(status))
	}
	return nil
}

// readAutostart relit ce que Windows retient pour Régie : la ligne inscrite, et si
// l'utilisateur l'a désactivée (premier octet impair de la valeur « StartupApproved »).
func readAutostart() (autostartEntry, error) {
	command, err := readRegistryValue(runKey, runValue)
	if err != nil {
		return autostartEntry{}, fmt.Errorf("lecture du démarrage impossible : %w", err)
	}
	approval, err := readRegistryValue(approvedKey, runValue)
	if err != nil {
		return autostartEntry{}, fmt.Errorf("lecture du démarrage impossible : %w", err)
	}
	return autostartEntry{Command: registryString(command), Disabled: len(approval) > 0 && approval[0]&1 == 1}, nil
}

// readRegistryValue lit une valeur de l'utilisateur courant ; nil si elle n'existe pas.
func readRegistryValue(path, name string) ([]byte, error) {
	keyPath, err := syscall.UTF16PtrFromString(path)
	if err != nil {
		return nil, err
	}
	valueName, err := syscall.UTF16PtrFromString(name)
	if err != nil {
		return nil, err
	}
	absent := func(err error) ([]byte, error) {
		if errors.Is(err, syscall.ERROR_FILE_NOT_FOUND) {
			return nil, nil
		}
		return nil, err
	}
	var key syscall.Handle
	if err := syscall.RegOpenKeyEx(syscall.HKEY_CURRENT_USER, keyPath, 0, syscall.KEY_READ, &key); err != nil {
		return absent(err)
	}
	defer syscall.RegCloseKey(key)
	var size uint32
	if err := syscall.RegQueryValueEx(key, valueName, nil, nil, nil, &size); err != nil {
		return absent(err)
	}
	if size == 0 {
		return nil, nil
	}
	data := make([]byte, size)
	if err := syscall.RegQueryValueEx(key, valueName, nil, nil, &data[0], &size); err != nil {
		return absent(err)
	}
	return data[:size], nil
}

// registryString lit un texte du registre (UTF-16, petit-boutiste, fini par un zéro).
func registryString(data []byte) string {
	units := make([]uint16, len(data)/2)
	for index := range units {
		units[index] = uint16(data[2*index]) | uint16(data[2*index+1])<<8
	}
	return syscall.UTF16ToString(units)
}

// repairAutostart remet l'inscription sur le programme qui tourne quand elle vise un
// autre fichier : un exécutable déplacé ou renommé ne démarrerait plus avec le PC. Le
// choix de l'utilisateur (activé ou non dans Windows) n'est pas touché.
func repairAutostart(executable string) {
	entry, err := readAutostart()
	if err != nil {
		log.Printf("lancement à l'ouverture de session : %v", err)
		return
	}
	state := entry.state(executable)
	log.Printf("lancement à l'ouverture de session : %s", state)
	if state != autostartElsewhere {
		return
	}
	if err := setRunCommand(executable); err != nil {
		log.Printf("lancement à l'ouverture de session : %v", err)
		return
	}
	log.Print("lancement à l'ouverture de session : l'inscription visait un autre fichier, elle suit maintenant celui-ci")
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
