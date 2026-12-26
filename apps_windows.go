//go:build windows

package main

import (
	"bytes"
	"errors"
	"fmt"
	"image"
	"image/png"
	"os"
	"path/filepath"
	"runtime"
	"syscall"
	"unsafe"
)

var (
	shell32Apps    = syscall.NewLazyDLL("shell32.dll")
	shellExecuteEx = shell32Apps.NewProc("ShellExecuteExW")
	shGetFileInfo  = shell32Apps.NewProc("SHGetFileInfoW")
	shGetImageList = shell32Apps.NewProc("SHGetImageList")

	ole32          = syscall.NewLazyDLL("ole32.dll")
	coInitializeEx = ole32.NewProc("CoInitializeEx")
	coUninitialize = ole32.NewProc("CoUninitialize")

	getIconInfo = user32.NewProc("GetIconInfo")
	destroyIcon = user32.NewProc("DestroyIcon")
	getDC       = user32.NewProc("GetDC")
	releaseDC   = user32.NewProc("ReleaseDC")

	gdi32        = syscall.NewLazyDLL("gdi32.dll")
	getObject    = gdi32.NewProc("GetObjectW")
	getDIBits    = gdi32.NewProc("GetDIBits")
	deleteObject = gdi32.NewProc("DeleteObject")
)

const (
	startMenuPrograms = `Microsoft\Windows\Start Menu\Programs`

	// Listes d'icônes de Windows : 256 px quand l'application en fournit une, sinon 48 px.
	imageListExtraLarge = 2
	imageListJumbo      = 4
	smallIconLimit      = 64  // une icône qui tient là-dedans n'existe pas en grand format
	servedIconSize      = 128 // les grandes icônes sont réduites de moitié avant l'envoi

	imageListGetIcon = 10 // rang de GetIcon dans la table de méthodes de IImageList
	comRelease       = 2  // rang de Release, commun à tous les objets COM
)

// iidImageList identifie l'interface IImageList : {46EB5926-582E-4017-9FDF-E8998DAA0950}.
var iidImageList = [16]byte{0x26, 0x59, 0xEB, 0x46, 0x2E, 0x58, 0x17, 0x40, 0x9F, 0xDF, 0xE8, 0x99, 0x8D, 0xAA, 0x09, 0x50}

// newLauncher ouvre les raccourcis du menu Démarrer : celui de l'utilisateur, puis celui
// commun à tous les comptes du PC.
func newLauncher() Launcher {
	var roots []startMenuRoot
	if base := os.Getenv("APPDATA"); base != "" {
		roots = append(roots, startMenuRoot{scope: "user", path: filepath.Join(base, startMenuPrograms)})
	}
	if base := os.Getenv("ProgramData"); base != "" {
		roots = append(roots, startMenuRoot{scope: "common", path: filepath.Join(base, startMenuPrograms)})
	}
	return &startMenuLauncher{roots: roots, packaged: packagedApps, open: openApp, icon: appIcon, probe: appProbe}
}

// onShellThread exécute un appel à l'interface de Windows comme elle l'exige : sur un
// seul fil, avec COM initialisé.
func onShellThread(work func() error) error {
	runtime.LockOSThread()
	defer runtime.UnlockOSThread()
	const apartmentThreaded, disableOLE1DDE = 0x2, 0x4
	if code, _, _ := coInitializeEx.Call(0, apartmentThreaded|disableOLE1DDE); int32(code) >= 0 {
		defer coUninitialize.Call()
	}
	return work()
}

// shellExecuteInfo reprend SHELLEXECUTEINFOW.
type shellExecuteInfo struct {
	size       uint32
	mask       uint32
	window     uintptr
	verb       *uint16
	file       *uint16
	parameters *uint16
	directory  *uint16
	show       int32
	instance   uintptr
	idList     uintptr
	class      *uint16
	classKey   uintptr
	hotKey     uint32
	monitor    uintptr
	process    uintptr
}

// shellOpen ouvre un fichier comme un double-clic dans l'Explorateur. Windows attend la
// fin du lancement avant de rendre la main, et n'affiche aucune fenêtre d'erreur sur le
// PC : l'échec est rendu à l'appelant, donc à la tablette.
func shellOpen(path string) error {
	return onShellThread(func() error {
		const noAsync, noErrorWindow, showNormal = 0x100, 0x400, 1
		info := shellExecuteInfo{mask: noAsync | noErrorWindow, verb: wide("open"), file: wide(path), show: showNormal}
		info.size = uint32(unsafe.Sizeof(info))
		if ok, _, reason := shellExecuteEx.Call(uintptr(unsafe.Pointer(&info))); ok == 0 {
			return fmt.Errorf("Windows n'a pas pu ouvrir « %s » : %w", filepath.Base(path), reason)
		}
		return nil
	})
}

// shellFileInfo reprend SHFILEINFOW.
type shellFileInfo struct {
	icon        uintptr
	iconIndex   int32
	attributes  uint32
	displayName [260]uint16
	typeName    [80]uint16
}

// shortcutIcon rend l'icône d'un raccourci en PNG : celle de l'application visée, sans
// la flèche des raccourcis.
func shortcutIcon(path string) ([]byte, error) {
	var encoded bytes.Buffer
	err := onShellThread(func() error {
		const systemIconIndex = 0x4000
		var info shellFileInfo
		if ok, _, _ := shGetFileInfo.Call(uintptr(unsafe.Pointer(wide(path))), 0, uintptr(unsafe.Pointer(&info)), unsafe.Sizeof(info), systemIconIndex); ok == 0 {
			return errors.New("Windows ne connaît pas l'icône de ce raccourci")
		}
		picture, err := systemIcon(int(info.iconIndex), imageListJumbo)
		if err == nil && isSmallIcon(picture) {
			err = errors.New("pas de grande icône")
		}
		if err == nil {
			picture = halve(picture)
		} else if picture, err = systemIcon(int(info.iconIndex), imageListExtraLarge); err != nil {
			return err
		}
		return png.Encode(&encoded, picture)
	})
	return encoded.Bytes(), err
}

// systemIcon lit une icône dans l'une des listes d'icônes de Windows.
func systemIcon(index, list int) (*image.NRGBA, error) {
	// Un objet COM commence par l'adresse de sa table de méthodes.
	var imageList *struct {
		methods *[imageListGetIcon + 1]uintptr
	}
	if code, _, _ := shGetImageList.Call(uintptr(list), uintptr(unsafe.Pointer(&iidImageList)), uintptr(unsafe.Pointer(&imageList))); int32(code) < 0 || imageList == nil {
		return nil, fmt.Errorf("liste d'icônes de Windows indisponible (code %#x)", uint32(code))
	}
	self := uintptr(unsafe.Pointer(imageList))
	defer syscall.SyscallN(imageList.methods[comRelease], self)

	const transparent = 0x1
	var icon uintptr
	if code, _, _ := syscall.SyscallN(imageList.methods[imageListGetIcon], self, uintptr(index), transparent, uintptr(unsafe.Pointer(&icon))); int32(code) < 0 || icon == 0 {
		return nil, fmt.Errorf("icône illisible (code %#x)", uint32(code))
	}
	defer destroyIcon.Call(icon)
	return iconPixels(icon)
}

// iconInfo reprend ICONINFO, gdiBitmap reprend BITMAP.
type iconInfo struct {
	isIcon   int32
	hotspotX uint32
	hotspotY uint32
	mask     uintptr
	color    uintptr
}

type gdiBitmap struct {
	kind       int32
	width      int32
	height     int32
	widthBytes int32
	planes     uint16
	bitsPixel  uint16
	bits       uintptr
}

// iconPixels convertit une icône de Windows en image. Une icône moderne porte sa
// transparence dans sa couche alpha ; une ancienne la décrit par un masque à part.
func iconPixels(icon uintptr) (*image.NRGBA, error) {
	var info iconInfo
	if ok, _, reason := getIconInfo.Call(icon, uintptr(unsafe.Pointer(&info))); ok == 0 {
		return nil, fmt.Errorf("icône illisible : %w", reason)
	}
	defer deleteObject.Call(info.mask)
	if info.color == 0 {
		return nil, errors.New("icône en noir et blanc non prise en charge")
	}
	defer deleteObject.Call(info.color)

	var bitmap gdiBitmap
	if size, _, _ := getObject.Call(info.color, unsafe.Sizeof(bitmap), uintptr(unsafe.Pointer(&bitmap))); size == 0 {
		return nil, errors.New("dimensions de l'icône illisibles")
	}
	width, height := int(bitmap.width), int(bitmap.height)
	color, err := bitmapBits(info.color, width, height)
	if err != nil {
		return nil, err
	}
	hasAlpha := false
	for i := 3; i < len(color); i += 4 {
		if color[i] != 0 {
			hasAlpha = true
			break
		}
	}
	var mask []byte
	if !hasAlpha {
		if mask, err = bitmapBits(info.mask, width, height); err != nil {
			return nil, err
		}
	}
	picture := image.NewNRGBA(image.Rect(0, 0, width, height))
	for i := 0; i < len(color); i += 4 {
		alpha := color[i+3]
		if !hasAlpha {
			alpha = 255
			if mask[i] != 0 { // blanc dans le masque : point transparent
				alpha = 0
			}
		}
		// Windows range les couleurs dans l'ordre bleu, vert, rouge.
		picture.Pix[i], picture.Pix[i+1], picture.Pix[i+2], picture.Pix[i+3] = color[i+2], color[i+1], color[i], alpha
	}
	return picture, nil
}

// bitmapBits lit les points d'une image de Windows, quatre octets par point, de haut en bas.
func bitmapBits(bitmap uintptr, width, height int) ([]byte, error) {
	if width <= 0 || height <= 0 || width > 1024 || height > 1024 {
		return nil, fmt.Errorf("dimensions d'icône inattendues : %d × %d", width, height)
	}
	// BITMAPINFOHEADER, suivi de la place que Windows peut vouloir pour des masques de couleur.
	header := struct {
		size          uint32
		width, height int32
		planes, bits  uint16
		compression   uint32
		sizeImage     uint32
		ppmX, ppmY    int32
		used, needed  uint32
		masks         [3]uint32
	}{width: int32(width), height: -int32(height), planes: 1, bits: 32}
	header.size = 40

	screen, _, _ := getDC.Call(0)
	if screen == 0 {
		return nil, errors.New("écran inaccessible pour lire l'icône")
	}
	defer releaseDC.Call(0, screen)
	points := make([]byte, width*height*4)
	if lines, _, _ := getDIBits.Call(screen, bitmap, 0, uintptr(height), uintptr(unsafe.Pointer(&points[0])), uintptr(unsafe.Pointer(&header)), 0); lines == 0 {
		return nil, errors.New("points de l'icône illisibles")
	}
	return points, nil
}

// isSmallIcon dit si le dessin n'occupe qu'un coin de l'image : c'est ce que rend
// Windows quand l'application n'a pas de grande icône.
func isSmallIcon(picture *image.NRGBA) bool {
	bounds := picture.Bounds()
	minX, minY, maxX, maxY := bounds.Max.X, bounds.Max.Y, -1, -1
	for y := bounds.Min.Y; y < bounds.Max.Y; y++ {
		for x := bounds.Min.X; x < bounds.Max.X; x++ {
			if picture.Pix[picture.PixOffset(x, y)+3] != 0 {
				minX, minY, maxX, maxY = min(minX, x), min(minY, y), max(maxX, x), max(maxY, y)
			}
		}
	}
	return maxX < 0 || (maxX-minX < smallIconLimit && maxY-minY < smallIconLimit)
}

// halve réduit l'image de moitié en moyennant les points quatre par quatre. Les couleurs
// sont pondérées par leur opacité, pour que les bords ne s'assombrissent pas.
func halve(picture *image.NRGBA) *image.NRGBA {
	size := picture.Bounds().Dx() / 2
	if size != servedIconSize {
		return picture
	}
	reduced := image.NewNRGBA(image.Rect(0, 0, size, size))
	for y := range size {
		for x := range size {
			var red, green, blue, alpha uint32
			for _, offset := range [4]int{picture.PixOffset(2*x, 2*y), picture.PixOffset(2*x+1, 2*y), picture.PixOffset(2*x, 2*y+1), picture.PixOffset(2*x+1, 2*y+1)} {
				opacity := uint32(picture.Pix[offset+3])
				red += uint32(picture.Pix[offset]) * opacity
				green += uint32(picture.Pix[offset+1]) * opacity
				blue += uint32(picture.Pix[offset+2]) * opacity
				alpha += opacity
			}
			if alpha == 0 {
				continue
			}
			target := reduced.PixOffset(x, y)
			reduced.Pix[target], reduced.Pix[target+1], reduced.Pix[target+2] = uint8(red/alpha), uint8(green/alpha), uint8(blue/alpha)
			reduced.Pix[target+3] = uint8((alpha + 2) / 4)
		}
	}
	return reduced
}
