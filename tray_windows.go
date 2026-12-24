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

	notifyAdd     = 0x0 // NIM_ADD
	notifyDelete  = 0x2 // NIM_DELETE
	notifyMessage = 0x1 // NIF_MESSAGE
	notifyIcon    = 0x2 // NIF_ICON
	notifyTip     = 0x4 // NIF_TIP

	menuText        = 0x0000 // MF_STRING
	menuSeparator   = 0x0800 // MF_SEPARATOR
	menuRightButton = 0x0002 // TPM_RIGHTBUTTON
	menuReturnID    = 0x0100 // TPM_RETURNCMD
	menuOpen        = 1
	menuQuit        = 2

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
	shellNotifyIcon       = syscall.NewLazyDLL("shell32.dll").NewProc("Shell_NotifyIconW")
	getModuleHandle       = syscall.NewLazyDLL("kernel32.dll").NewProc("GetModuleHandleW")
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
func showTrayMenu(window uintptr) uintptr {
	menu, _, _ := createPopupMenu.Call()
	defer destroyMenu.Call(menu)
	appendMenu.Call(menu, menuText, menuOpen, uintptr(unsafe.Pointer(wide("Ouvrir la télécommande"))))
	appendMenu.Call(menu, menuSeparator, 0, 0)
	appendMenu.Call(menu, menuText, menuQuit, uintptr(unsafe.Pointer(wide("Quitter"))))
	var cursor struct{ x, y int32 }
	getCursorPos.Call(uintptr(unsafe.Pointer(&cursor)))
	setForegroundWindow.Call(window) // sans cela, le menu ne se referme pas en cliquant ailleurs
	choice, _, _ := trackPopupMenu.Call(menu, menuRightButton|menuReturnID, uintptr(cursor.x), uintptr(cursor.y), 0, window, 0)
	return choice
}

// runTray installe l'icône et traite ses messages jusqu'à ce que l'utilisateur quitte,
// puis appelle quit. À lancer dans sa propre goroutine.
func runTray(openURL string, quit func()) {
	runtime.LockOSThread() // la fenêtre et sa boucle de messages vivent sur un même thread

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
				openBrowser(openURL)
			case wmRButtonUp, wmContextMenu:
				switch showTrayMenu(window) {
				case menuOpen:
					openBrowser(openURL)
				case menuQuit:
					destroyWindow.Call(window)
				}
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
	addIcon()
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
	quit()
}
