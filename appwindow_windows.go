//go:build windows

package main

import (
	"fmt"
	"log"
	"path/filepath"
	"strings"
	"sync"
	"syscall"
	"time"
	"unsafe"
)

// Une application déjà ouverte n'est pas lancée une seconde fois : sa fenêtre est
// ramenée à l'écran, même réduite dans la barre des tâches. Rangée dans la zone de
// notification, elle n'a plus de fenêtre visible : elle est alors relancée, ce qui lui
// fait rouvrir la sienne, et Régie la passe devant les autres dès qu'elle paraît.

var (
	coCreateInstance = ole32.NewProc("CoCreateInstance")

	enumWindows              = user32.NewProc("EnumWindows")
	isWindowVisible          = user32.NewProc("IsWindowVisible")
	isIconic                 = user32.NewProc("IsIconic")
	showWindow               = user32.NewProc("ShowWindow")
	getWindow                = user32.NewProc("GetWindow")
	getShellWindow           = user32.NewProc("GetShellWindow")
	getForegroundWindow      = user32.NewProc("GetForegroundWindow")
	getWindowLongPtr         = user32.NewProc("GetWindowLongPtrW")
	getWindowTextLength      = user32.NewProc("GetWindowTextLengthW")
	getWindowThreadProcessID = user32.NewProc("GetWindowThreadProcessId")
	postMessage              = user32.NewProc("PostMessageW")
	sendInput                = user32.NewProc("SendInput")

	kernel32                  = syscall.NewLazyDLL("kernel32.dll")
	openProcess               = kernel32.NewProc("OpenProcess")
	queryFullProcessImageName = kernel32.NewProc("QueryFullProcessImageNameW")
	closeHandle               = kernel32.NewProc("CloseHandle")
)

const (
	maxPath = 260

	// Rangs dans les tables de méthodes de IShellLinkW et de IPersistFile.
	comQueryInterface     = 0
	shellLinkGetPath      = 3
	shellLinkGetArguments = 10
	persistFileLoad       = 5
)

// Identifiants COM : la classe ShellLink {00021401-…}, et les interfaces IShellLinkW
// {000214F9-…} et IPersistFile {0000010B-…}, toutes terminées par C000-000000000046.
var (
	clsidShellLink = [16]byte{0x01, 0x14, 0x02, 0x00, 0, 0, 0, 0, 0xC0, 0, 0, 0, 0, 0, 0, 0x46}
	iidShellLink   = [16]byte{0xF9, 0x14, 0x02, 0x00, 0, 0, 0, 0, 0xC0, 0, 0, 0, 0, 0, 0, 0x46}
	iidPersistFile = [16]byte{0x0B, 0x01, 0x00, 0x00, 0, 0, 0, 0, 0xC0, 0, 0, 0, 0, 0, 0, 0x46}
)

// Après un lancement, la fenêtre de l'application est guettée pendant ce délai.
const (
	launchWatch = 8 * time.Second
	launchPoll  = 200 * time.Millisecond
)

// openShortcut ouvre l'application d'un raccourci. Si elle tourne déjà, sa fenêtre est
// ramenée à l'écran au lieu d'en lancer une autre.
func openShortcut(path string) error {
	matches := shortcutMatcher(path)
	if matches != nil {
		if window := appWindow(matches); window != 0 {
			showAppWindow(window)
			return nil
		}
	}
	// Le programme lancé hérite du droit de passer devant : une application à instance
	// unique peut ainsi réafficher sa propre fenêtre.
	allowForeground()
	if err := shellOpen(path); err != nil {
		return err
	}
	if matches != nil {
		go func() {
			if !bringForwardWhenShown(matches, launchWatch) {
				log.Printf("application lancée, mais aucune fenêtre n'est apparue en %s : %s", launchWatch, filepath.Base(path))
			}
		}()
	}
	return nil
}

// appProbe rend de quoi dire si l'application d'un raccourci a une fenêtre ouverte (dans
// la barre des tâches, même réduite), ou nil si le PC ne sait pas la reconnaître : une
// application du Store, un raccourci internet, un raccourci lancé avec des arguments.
func appProbe(path string) func() bool {
	if strings.HasPrefix(path, appsFolderPrefix) {
		return nil
	}
	matches := shortcutMatcher(path)
	if matches == nil {
		return nil
	}
	return func() bool { return appWindow(matches) != 0 }
}

// shortcutMatcher rend de quoi reconnaître le programme d'un raccourci parmi ceux qui
// tournent, ou nil si le raccourci ne permet pas de le dire.
func shortcutMatcher(shortcutPath string) func(running string) bool {
	if !strings.EqualFold(filepath.Ext(shortcutPath), ".lnk") {
		return nil
	}
	var program, arguments string
	err := onShellThread(func() (err error) {
		program, arguments, err = shortcutTarget(shortcutPath)
		return err
	})
	if err != nil {
		return nil
	}
	return shortcutProgram(program, arguments)
}

// bringForwardWhenShown guette la fenêtre d'une application qu'on vient de lancer et la
// passe devant les autres dès qu'elle paraît. Le droit de passer devant se perd en
// chemin quand le lancement passe par un intermédiaire (le lanceur Squirrel) ou réveille
// une application déjà ouverte, rangée dans la zone de notification : sa fenêtre revient
// alors derrière les autres, et rien ne semble se passer. Rend false si aucune fenêtre
// n'est apparue dans le délai.
func bringForwardWhenShown(matches func(program string) bool, watch time.Duration) bool {
	for deadline := time.Now().Add(watch); time.Now().Before(deadline); time.Sleep(launchPoll) {
		if window := appWindow(matches); window != 0 {
			showAppWindow(window)
			return true
		}
	}
	return false
}

// Un installeur Squirrel (Discord, entre autres) ne met pas l'application dans son
// raccourci, mais son lanceur : « Update.exe --processStart Discord.exe ». L'application
// elle-même est rangée plus bas, dans un dossier par version (app-1.0.9/Discord.exe).
const (
	squirrelLauncher = "Update.exe"
	squirrelStart    = "--processStart"
)

// shortcutProgram rend de quoi reconnaître, parmi les programmes en cours, celui qu'ouvre
// un raccourci, ou nil si le raccourci ne le dit pas. Avec des arguments, le même
// programme sert en général à plusieurs applications (un navigateur et ses applications
// web, par exemple) et sa fenêtre ne serait pas forcément la bonne : seul le lanceur
// Squirrel, qui nomme l'application à ouvrir, fait exception.
func shortcutProgram(program, arguments string) func(running string) bool {
	if !strings.EqualFold(filepath.Ext(program), ".exe") {
		return nil
	}
	if strings.TrimSpace(arguments) == "" {
		return sameProgram(program)
	}
	name := squirrelProgram(program, arguments)
	if name == "" {
		return nil
	}
	folder := filepath.Dir(program) + string(filepath.Separator)
	return func(running string) bool {
		return len(running) > len(folder) && strings.EqualFold(running[:len(folder)], folder) && strings.EqualFold(filepath.Base(running), name)
	}
}

func sameProgram(program string) func(running string) bool {
	return func(running string) bool { return strings.EqualFold(running, program) }
}

// squirrelProgram rend le nom du programme que lance un raccourci Squirrel, ou une chaîne
// vide si ce n'en est pas un.
func squirrelProgram(program, arguments string) string {
	if !strings.EqualFold(filepath.Base(program), squirrelLauncher) {
		return ""
	}
	_, rest, found := strings.Cut(arguments, squirrelStart)
	if !found {
		return ""
	}
	rest = strings.TrimLeft(rest, " =")
	name, _, _ := strings.Cut(rest, " ")
	if strings.HasPrefix(rest, `"`) {
		name, _, _ = strings.Cut(rest[1:], `"`)
	}
	// Un simple nom de programme, sans chemin : il est cherché sous le dossier du lanceur.
	if name == "" || filepath.Base(name) != name || !strings.EqualFold(filepath.Ext(name), ".exe") {
		return ""
	}
	return name
}

// shortcutTarget lit le programme et les arguments d'un raccourci .lnk. À appeler sur
// le fil de l'interface de Windows.
func shortcutTarget(path string) (program, arguments string, err error) {
	// Un objet COM commence par l'adresse de sa table de méthodes.
	var link *struct {
		methods *[shellLinkGetArguments + 1]uintptr
	}
	const inProcessServer = 0x1
	if code, _, _ := coCreateInstance.Call(uintptr(unsafe.Pointer(&clsidShellLink)), 0, inProcessServer, uintptr(unsafe.Pointer(&iidShellLink)), uintptr(unsafe.Pointer(&link))); int32(code) < 0 || link == nil {
		return "", "", fmt.Errorf("lecture des raccourcis indisponible (code %#x)", uint32(code))
	}
	self := uintptr(unsafe.Pointer(link))
	defer syscall.SyscallN(link.methods[comRelease], self)

	var file *struct {
		methods *[persistFileLoad + 1]uintptr
	}
	if code, _, _ := syscall.SyscallN(link.methods[comQueryInterface], self, uintptr(unsafe.Pointer(&iidPersistFile)), uintptr(unsafe.Pointer(&file))); int32(code) < 0 || file == nil {
		return "", "", fmt.Errorf("raccourci illisible (code %#x)", uint32(code))
	}
	fileSelf := uintptr(unsafe.Pointer(file))
	defer syscall.SyscallN(file.methods[comRelease], fileSelf)

	const readOnly = 0
	if code, _, _ := syscall.SyscallN(file.methods[persistFileLoad], fileSelf, uintptr(unsafe.Pointer(wide(path))), readOnly); int32(code) < 0 {
		return "", "", fmt.Errorf("raccourci illisible (code %#x)", uint32(code))
	}
	var target, parameters [maxPath]uint16
	// Un code non nul signale un raccourci sans programme (un dossier, un lien web).
	if code, _, _ := syscall.SyscallN(link.methods[shellLinkGetPath], self, uintptr(unsafe.Pointer(&target[0])), maxPath, 0, 0); code != 0 {
		return "", "", fmt.Errorf("ce raccourci ne désigne pas un programme (code %#x)", uint32(code))
	}
	if code, _, _ := syscall.SyscallN(link.methods[shellLinkGetArguments], self, uintptr(unsafe.Pointer(&parameters[0])), maxPath); int32(code) < 0 {
		return "", "", fmt.Errorf("arguments du raccourci illisibles (code %#x)", uint32(code))
	}
	return syscall.UTF16ToString(target[:]), syscall.UTF16ToString(parameters[:]), nil
}

// windowSearch porte la recherche en cours : Windows rappelle une fonction fixe pour
// chaque fenêtre, et le nombre de ces fonctions est limité, d'où une seule pour toutes
// les recherches.
var windowSearch struct {
	sync.Mutex
	callback uintptr
	accept   func(window uintptr) bool
	found    uintptr
}

// appWindow rend la fenêtre d'un programme en cours d'exécution, reconnu par son chemin,
// ou 0. Windows énumère les fenêtres de la plus récemment utilisée à la plus ancienne :
// la première qui convient est donc la bonne.
func appWindow(matches func(program string) bool) uintptr {
	windowSearch.Lock()
	defer windowSearch.Unlock()
	if windowSearch.callback == 0 {
		windowSearch.callback = syscall.NewCallback(func(window, _ uintptr) uintptr {
			if !windowSearch.accept(window) {
				return 1 // fenêtre suivante
			}
			windowSearch.found = window
			return 0
		})
	}
	windowSearch.found = 0
	windowSearch.accept = func(window uintptr) bool {
		return isAppWindow(window) && matches(windowProgram(window))
	}
	enumWindows.Call(windowSearch.callback, 0)
	return windowSearch.found
}

// isAppWindow reconnaît une fenêtre qu'on trouverait dans la barre des tâches : visible
// (même réduite), titrée, sans fenêtre parente, et qui n'est ni une palette ni le bureau.
func isAppWindow(window uintptr) bool {
	const ownerWindow, toolWindow = 4, 0x80
	extendedStyle := int32(-20)
	if visible, _, _ := isWindowVisible.Call(window); visible == 0 {
		return false
	}
	if owner, _, _ := getWindow.Call(window, ownerWindow); owner != 0 {
		return false
	}
	if desktop, _, _ := getShellWindow.Call(); window == desktop {
		return false
	}
	if style, _, _ := getWindowLongPtr.Call(window, uintptr(extendedStyle)); style&toolWindow != 0 {
		return false
	}
	length, _, _ := getWindowTextLength.Call(window)
	return length > 0
}

// windowProgram rend le chemin du programme auquel appartient une fenêtre, ou une chaîne
// vide si Windows refuse de le dire (programme protégé).
func windowProgram(window uintptr) string {
	var processID uint32
	getWindowThreadProcessID.Call(window, uintptr(unsafe.Pointer(&processID)))
	return processProgram(processID)
}

// processProgram rend le chemin du programme d'un processus, ou une chaîne vide si
// Windows refuse de le dire (programme protégé).
func processProgram(processID uint32) string {
	const queryLimitedInformation = 0x1000
	process, _, _ := openProcess.Call(queryLimitedInformation, 0, uintptr(processID))
	if process == 0 {
		return ""
	}
	defer closeHandle.Call(process)
	var path [1024]uint16
	size := uint32(len(path))
	if ok, _, _ := queryFullProcessImageName.Call(process, 0, uintptr(unsafe.Pointer(&path[0])), uintptr(unsafe.Pointer(&size))); ok == 0 {
		return ""
	}
	return syscall.UTF16ToString(path[:size])
}

// showAppWindow ramène une fenêtre à l'écran : restaurée si elle était réduite, puis
// placée devant les autres.
func showAppWindow(window uintptr) {
	const restore = 9
	if minimized, _, _ := isIconic.Call(window); minimized != 0 {
		showWindow.Call(window, restore)
		// Une fenêtre qui est restée réduite reçoit la demande que lui ferait la barre des
		// tâches : c'est alors l'application elle-même qui se restaure.
		if still, _, _ := isIconic.Call(window); still != 0 {
			const systemCommand, commandRestore = 0x0112, 0xF120
			postMessage.Call(window, systemCommand, commandRestore, 0)
		}
	}
	allowForeground()
	setForegroundWindow.Call(window)
}

// mouseInput reprend INPUT pour une entrée de souris.
type mouseInput struct {
	kind              uint32
	_                 uint32
	dx, dy            int32
	data, flags, time uint32
	_                 uint32
	extra             uintptr
}

// allowForeground donne à Régie le droit de faire passer une fenêtre devant les autres.
// Windows le réserve au programme qui vient de recevoir une action de l'utilisateur :
// une entrée de souris vide (ni mouvement ni bouton) en tient lieu, sans rien changer à
// l'écran.
func allowForeground() {
	var input mouseInput
	sendInput.Call(1, uintptr(unsafe.Pointer(&input)), unsafe.Sizeof(input))
}
