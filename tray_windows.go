package main

import (
	_ "embed"
	"log"
	"runtime"
	"syscall"
	"unsafe"
)

// Icône de la zone de notification : un clic ouvre la télécommande dans le navigateur,
// un clic droit propose de l'ouvrir ou de quitter. Écrite directement sur l'API Win32
// (fenêtre cachée + boucle de messages), sans dépendance.

//go:embed tray.png
var trayIconPNG []byte

const (
	trayTitle       = appTitle + " : télécommande Voicemeeter"
	trayWindowClass = "RegieTray"

	wmDestroy       = 0x0002
	wmClose         = 0x0010
	wmContextMenu   = 0x007B
	wmLButtonUp     = 0x0202
	wmLButtonDblClk = 0x0203
	wmRButtonUp     = 0x0205
	wmTrayIcon      = 0x8001 // WM_APP + 1 : message privé envoyé par l'icône

	notifyAdd     = 0x0  // NIM_ADD
	notifyDelete  = 0x2  // NIM_DELETE
	notifyMessage = 0x1  // NIF_MESSAGE
	notifyIcon    = 0x2  // NIF_ICON
	notifyTip     = 0x4  // NIF_TIP
	notifyInfo    = 0x10 // NIF_INFO : une bulle accompagne l'icône
	balloonInfo   = 0x1  // NIIF_INFO

	menuText        = 0x0000 // MF_STRING
	menuGrayed      = 0x0001 // MF_GRAYED
	menuChecked     = 0x0008 // MF_CHECKED
	menuSeparator   = 0x0800 // MF_SEPARATOR
	menuRightButton = 0x0002 // TPM_RIGHTBUTTON
	menuReturnID    = 0x0100 // TPM_RETURNCMD

	clipboardText   = 13      // CF_UNICODETEXT
	memoryMoveable  = 0x0002  // GMEM_MOVEABLE
	messageYesNo    = 0x0004  // MB_YESNO
	messageQuestion = 0x0020  // MB_ICONQUESTION
	messageFront    = 0x10000 // MB_SETFOREGROUND : la boîte passe devant, Régie n'a pas de fenêtre
	answerYes       = 6       // IDYES

	iconResourceVersion = 0x00030000
	defaultAppIcon      = 32512 // IDI_APPLICATION
)

var (
	user32                = syscall.NewLazyDLL("user32.dll")
	registerClassEx       = user32.NewProc("RegisterClassExW")
	createWindowEx        = user32.NewProc("CreateWindowExW")
	defWindowProc         = user32.NewProc("DefWindowProcW")
	destroyWindow         = user32.NewProc("DestroyWindow")
	postQuitMessage       = user32.NewProc("PostQuitMessage")
	getMessage            = user32.NewProc("GetMessageW")
	translateMessage      = user32.NewProc("TranslateMessage")
	dispatchMessage       = user32.NewProc("DispatchMessageW")
	createPopupMenu       = user32.NewProc("CreatePopupMenu")
	appendMenu            = user32.NewProc("AppendMenuW")
	trackPopupMenu        = user32.NewProc("TrackPopupMenu")
	destroyMenu           = user32.NewProc("DestroyMenu")
	getCursorPos          = user32.NewProc("GetCursorPos")
	setForegroundWindow   = user32.NewProc("SetForegroundWindow")
	loadIcon              = user32.NewProc("LoadIconW")
	createIconFromBytes   = user32.NewProc("CreateIconFromResourceEx")
	registerWindowMessage = user32.NewProc("RegisterWindowMessageW")
	openClipboard         = user32.NewProc("OpenClipboard")
	emptyClipboard        = user32.NewProc("EmptyClipboard")
	setClipboardData      = user32.NewProc("SetClipboardData")
	closeClipboard        = user32.NewProc("CloseClipboard")
	shellNotifyIcon       = syscall.NewLazyDLL("shell32.dll").NewProc("Shell_NotifyIconW")
	getModuleHandle       = kernel32.NewProc("GetModuleHandleW")
	globalAlloc           = kernel32.NewProc("GlobalAlloc")
	globalLock            = kernel32.NewProc("GlobalLock")
	globalUnlock          = kernel32.NewProc("GlobalUnlock")
	globalFree            = kernel32.NewProc("GlobalFree")
	moveMemory            = kernel32.NewProc("RtlMoveMemory")
)

// Structures Win32, dans la disposition attendue par l'API en 64 bits.
type windowClass struct {
	size       uint32
	style      uint32
	procedure  uintptr
	classExtra int32
	extra      int32
	instance   uintptr
	icon       uintptr
	cursor     uintptr
	background uintptr
	menuName   *uint16
	className  *uint16
	smallIcon  uintptr
}

type notifyIconData struct {
	size            uint32
	window          uintptr
	id              uint32
	flags           uint32
	callbackMessage uint32
	icon            uintptr
	tip             [128]uint16
	state           uint32
	stateMask       uint32
	info            [256]uint16
	version         uint32
	infoTitle       [64]uint16
	infoFlags       uint32
	guid            [16]byte
	balloonIcon     uintptr
}

type windowMessage struct {
	window  uintptr
	message uint32
	wParam  uintptr
	lParam  uintptr
	time    uint32
	x, y    int32
	private uint32
}

func wide(text string) *uint16 {
	pointer, err := syscall.UTF16PtrFromString(text)
	if err != nil {
		panic(err) // constantes internes uniquement
	}
	return pointer
}

func loadTrayIcon() uintptr {
	icon, _, _ := createIconFromBytes.Call(
		uintptr(unsafe.Pointer(&trayIconPNG[0])), uintptr(len(trayIconPNG)), 1, iconResourceVersion, 0, 0, 0,
	)
	if icon == 0 {
		icon, _, _ = loadIcon.Call(0, defaultAppIcon)
	}
	return icon
}

// showTrayMenu affiche le menu sous le pointeur et renvoie l'entrée choisie (0 si aucune).
func showTrayMenu(window uintptr, items []trayItem) uintptr {
	menu, _, _ := createPopupMenu.Call()
	defer destroyMenu.Call(menu)
	for _, item := range items {
		if item.Text == "" {
			appendMenu.Call(menu, menuSeparator, 0, 0)
			continue
		}
		flags := uintptr(menuText)
		if item.Checked {
			flags |= menuChecked
		}
		if item.Grayed {
			flags |= menuGrayed
		}
		text, err := syscall.UTF16PtrFromString(item.Text)
		if err != nil {
			continue
		}
		appendMenu.Call(menu, flags, item.ID, uintptr(unsafe.Pointer(text)))
	}
	var cursor struct{ x, y int32 }
	getCursorPos.Call(uintptr(unsafe.Pointer(&cursor)))
	setForegroundWindow.Call(window) // sans cela, le menu ne se referme pas en cliquant ailleurs
	choice, _, _ := trackPopupMenu.Call(menu, menuRightButton|menuReturnID, uintptr(cursor.x), uintptr(cursor.y), 0, window, 0)
	return choice
}

// copyToClipboard met un texte dans le presse-papiers de Windows.
func copyToClipboard(window uintptr, text string) bool {
	units, err := syscall.UTF16FromString(text)
	if err != nil {
		return false
	}
	if opened, _, _ := openClipboard.Call(window); opened == 0 {
		return false
	}
	defer closeClipboard.Call()
	emptyClipboard.Call()
	size := uintptr(len(units) * 2)
	memory, _, _ := globalAlloc.Call(memoryMoveable, size)
	if memory == 0 {
		return false
	}
	target, _, _ := globalLock.Call(memory)
	if target == 0 {
		globalFree.Call(memory)
		return false
	}
	moveMemory.Call(target, uintptr(unsafe.Pointer(&units[0])), size)
	globalUnlock.Call(memory)
	if set, _, _ := setClipboardData.Call(clipboardText, memory); set == 0 {
		globalFree.Call(memory)
		return false
	}
	return true // la mémoire appartient maintenant au presse-papiers
}

// askYesNo pose une question dans une boîte de dialogue.
func askYesNo(title, text string) bool {
	titlePointer, _ := syscall.UTF16PtrFromString(title)
	textPointer, _ := syscall.UTF16PtrFromString(text)
	answer, _, _ := messageBox.Call(0, uintptr(unsafe.Pointer(textPointer)), uintptr(unsafe.Pointer(titlePointer)), messageYesNo|messageQuestion|messageFront)
	return answer == answerYes
}

// tellFront affiche un message devant les autres fenêtres.
func tellFront(title, text string) {
	titlePointer, _ := syscall.UTF16PtrFromString(title)
	textPointer, _ := syscall.UTF16PtrFromString(text)
	messageBox.Call(0, uintptr(unsafe.Pointer(textPointer)), uintptr(unsafe.Pointer(titlePointer)), messageBoxInf|messageFront)
}

// runTray installe l'icône et traite ses messages jusqu'à ce que l'utilisateur quitte,
// puis appelle quit. À lancer dans sa propre goroutine.
func runTray(actions trayActions) {
	runtime.LockOSThread() // la fenêtre et sa boucle de messages vivent sur un même thread
	tell := func(text string) { tellFront(appTitle, text) }

	// Ce que fait une entrée du menu. Une boîte de dialogue s'ouvre hors de la boucle de
	// messages : l'icône reste vivante pendant qu'elle est affichée.
	choose := func(window, choice uintptr, state AutostartState) {
		switch choice {
		case trayOpen:
			openBrowser(actions.openURL)
		case trayPair:
			openBrowser(actions.openURL + pairingFragment)
		case trayLink:
			links := actions.links()
			copied := len(links) > 0 && copyToClipboard(window, links[0])
			go tell(linkMessage(links, copied))
		case trayAutostart:
			if err := actions.toggleAutostart(state); err != nil {
				go tell(err.Error())
			}
		case trayUpdate:
			go actions.checkUpdate(tell, func(text string) bool { return askYesNo(appTitle, text) })
		case trayQuit:
			destroyWindow.Call(window)
		}
	}

	instance, _, _ := getModuleHandle.Call(0)
	taskbarCreated, _, _ := registerWindowMessage.Call(uintptr(unsafe.Pointer(wide("TaskbarCreated"))))
	var icon notifyIconData
	addIcon := func() {
		if added, _, err := shellNotifyIcon.Call(notifyAdd, uintptr(unsafe.Pointer(&icon))); added == 0 {
			log.Printf("icône de notification : %v", err)
		}
	}

	procedure := syscall.NewCallback(func(window, message, wParam, lParam uintptr) uintptr {
		switch message {
		case wmTrayIcon:
			switch lParam & 0xFFFF {
			case wmLButtonUp, wmLButtonDblClk:
				openBrowser(actions.openURL)
			case wmRButtonUp, wmContextMenu:
				state, err := actions.autostart.State()
				if err != nil {
					log.Printf("icône de notification, lancement à l'ouverture de session : %v", err)
					state = autostartUnknown
				}
				choose(window, showTrayMenu(window, trayMenu(state)), state)
			}
			return 0
		case wmClose:
			destroyWindow.Call(window)
			return 0
		case wmDestroy:
			shellNotifyIcon.Call(notifyDelete, uintptr(unsafe.Pointer(&icon)))
			postQuitMessage.Call(0)
			return 0
		case taskbarCreated: // l'Explorateur a redémarré : il a oublié l'icône
			addIcon()
			return 0
		}
		result, _, _ := defWindowProc.Call(window, message, wParam, lParam)
		return result
	})

	class := windowClass{procedure: procedure, instance: instance, className: wide(trayWindowClass)}
	class.size = uint32(unsafe.Sizeof(class))
	if atom, _, err := registerClassEx.Call(uintptr(unsafe.Pointer(&class))); atom == 0 {
		log.Printf("icône de notification, classe de fenêtre : %v", err)
		return
	}
	window, _, err := createWindowEx.Call(
		0, uintptr(unsafe.Pointer(class.className)), uintptr(unsafe.Pointer(wide(trayTitle))),
		0, 0, 0, 0, 0, 0, 0, instance, 0,
	)
	if window == 0 {
		log.Printf("icône de notification, fenêtre : %v", err)
		return
	}

	icon = notifyIconData{window: window, id: 1, flags: notifyMessage | notifyIcon | notifyTip, callbackMessage: wmTrayIcon, icon: loadTrayIcon()}
	icon.size = uint32(unsafe.Sizeof(icon))
	copy(icon.tip[:], syscall.StringToUTF16(trayTitle))
	if actions.announce {
		icon.flags |= notifyInfo
		icon.infoFlags = balloonInfo
		copy(icon.infoTitle[:], syscall.StringToUTF16(appTitle+" est lancée"))
		copy(icon.info[:], syscall.StringToUTF16("Un clic sur son icône l'ouvre ; un clic droit montre le QR code, le lien et les options."))
	}
	addIcon()
	// La bulle ne se montre qu'une fois : une icône remise après un redémarrage de
	// l'Explorateur ne la répète pas.
	icon.flags &^= notifyInfo
	log.Print("icône de notification installée")

	var message windowMessage
	for {
		status, _, _ := getMessage.Call(uintptr(unsafe.Pointer(&message)), 0, 0, 0)
		if int32(status) <= 0 { // 0 : WM_QUIT ; -1 : erreur
			break
		}
		translateMessage.Call(uintptr(unsafe.Pointer(&message)))
		dispatchMessage.Call(uintptr(unsafe.Pointer(&message)))
	}
	log.Print("arrêt demandé depuis l'icône de notification")
	actions.quit()
}
