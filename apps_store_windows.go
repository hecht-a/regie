//go:build windows

package main

import (
	"bytes"
	"errors"
	"fmt"
	"image"
	"image/png"
	"strings"
	"syscall"
	"unsafe"
)

// Applications installées par le Microsoft Store (Apple Music, Calculatrice…). Elles
// n'ont pas de raccourci dans les dossiers du menu Démarrer : Windows les range dans un
// dossier virtuel, « Applications », où chacune porte un identifiant de la forme
// « Editeur.Application_code!App ». On les ouvre par cet identifiant.

var (
	shGetKnownFolderItem        = shell32Apps.NewProc("SHGetKnownFolderItem")
	shCreateItemFromParsingName = shell32Apps.NewProc("SHCreateItemFromParsingName")
	coTaskMemFree               = ole32.NewProc("CoTaskMemFree")
)

const (
	appsFolderPrefix = `shell:AppsFolder\`

	// Rangs dans les tables de méthodes de IShellItem, IEnumShellItems et IShellItemImageFactory.
	shellItemBindToHandler  = 3
	shellItemGetDisplayName = 5
	enumShellItemsNext      = 3
	imageFactoryGetImage    = 3

	displayNameNormal  = 0          // SIGDN_NORMALDISPLAY : le nom affiché
	displayNameParsing = 0x80018001 // SIGDN_PARENTRELATIVEPARSING : l'identifiant de l'application
	imageIconOnly      = 0x4        // SIIGBF_ICONONLY : l'icône, pas un aperçu
	maxShellNameLength = 1024
)

var (
	folderIDAppsFolder       = comGUID("1E87508D-89C2-42F0-8A7E-645A0F50CA58")
	iidShellItem             = comGUID("43826D1E-E718-42EE-BC55-A1E261C37BFE")
	bhidEnumItems            = comGUID("94F60519-2850-4924-AA5A-D15E84868039")
	iidEnumShellItems        = comGUID("70629033-E363-4A28-A567-0DB78006E6D7")
	iidShellItemImageFactory = comGUID("BCC18B79-BA16-442F-80C4-8A59C30C463B")
)

// shellItemName lit un nom d'un élément de l'interface de Windows, qui le rend dans une
// mémoire à libérer.
func shellItemName(item *comObject, kind uintptr) string {
	var text *uint16
	if item.call(shellItemGetDisplayName, kind, uintptr(unsafe.Pointer(&text))) < 0 || text == nil {
		return ""
	}
	defer coTaskMemFree.Call(uintptr(unsafe.Pointer(text)))
	return syscall.UTF16ToString(unsafe.Slice(text, maxShellNameLength))
}

// packagedApps liste les applications du Microsoft Store, telles que le menu Démarrer
// les montre. Les applications classiques du même dossier sont laissées de côté : leurs
// raccourcis sont déjà lus sur le disque.
func packagedApps() []shortcut {
	var found []shortcut
	_ = onShellThread(func() error {
		var folder *comObject
		if code, _, _ := shGetKnownFolderItem.Call(uintptr(unsafe.Pointer(&folderIDAppsFolder)), 0, 0, uintptr(unsafe.Pointer(&iidShellItem)), uintptr(unsafe.Pointer(&folder))); int32(code) < 0 || folder == nil {
			return fmt.Errorf("dossier des applications illisible (code %#x)", uint32(code))
		}
		defer folder.release()
		var items *comObject
		if code := folder.call(shellItemBindToHandler, 0, uintptr(unsafe.Pointer(&bhidEnumItems)), uintptr(unsafe.Pointer(&iidEnumShellItems)), uintptr(unsafe.Pointer(&items))); code < 0 || items == nil {
			return fmt.Errorf("applications illisibles (code %#x)", uint32(code))
		}
		defer items.release()
		for len(found) < maxApps {
			var item *comObject
			var fetched uint32
			// Un code non nul marque la fin de la liste.
			if items.call(enumShellItemsNext, 1, uintptr(unsafe.Pointer(&item)), uintptr(unsafe.Pointer(&fetched))) != 0 || fetched == 0 || item == nil {
				break
			}
			name, id := shellItemName(item, displayNameNormal), shellItemName(item, displayNameParsing)
			item.release()
			// Le point d'exclamation sépare le paquet de l'application : seules celles du
			// Store en portent un.
			if name != "" && strings.Contains(id, "!") && !strings.ContainsAny(id, `\/`) {
				found = append(found, shortcut{App: App{ID: storeScope + ":" + id, Name: name}, path: appsFolderPrefix + id})
			}
		}
		return nil
	})
	return found
}

// openApp ouvre une application du menu Démarrer : un raccourci, ou une application du
// Store, que Windows ramène lui-même devant si elle est déjà ouverte.
func openApp(path string) error {
	if !strings.HasPrefix(path, appsFolderPrefix) {
		return openShortcut(path)
	}
	allowForeground()
	return shellOpen(path)
}

// appIcon rend l'icône d'une application du menu Démarrer, en PNG.
func appIcon(path string) ([]byte, error) {
	if !strings.HasPrefix(path, appsFolderPrefix) {
		return shortcutIcon(path)
	}
	var encoded bytes.Buffer
	err := onShellThread(func() error {
		var item *comObject
		if code, _, _ := shCreateItemFromParsingName.Call(uintptr(unsafe.Pointer(wide(path))), 0, uintptr(unsafe.Pointer(&iidShellItem)), uintptr(unsafe.Pointer(&item))); int32(code) < 0 || item == nil {
			return fmt.Errorf("application introuvable pour son icône (code %#x)", uint32(code))
		}
		defer item.release()
		factory := item.query(&iidShellItemImageFactory)
		if factory == nil {
			return errors.New("Windows ne dessine pas l'icône de cette application")
		}
		defer factory.release()
		// La taille voulue se passe d'un bloc : largeur dans la moitié basse, hauteur dans la haute.
		var bitmap uintptr
		size := uintptr(servedIconSize) | uintptr(servedIconSize)<<32
		if code := factory.call(imageFactoryGetImage, size, imageIconOnly, uintptr(unsafe.Pointer(&bitmap))); code < 0 || bitmap == 0 {
			return fmt.Errorf("icône illisible (code %#x)", uint32(code))
		}
		defer deleteObject.Call(bitmap)
		picture, err := bitmapPicture(bitmap)
		if err != nil {
			return err
		}
		return png.Encode(&encoded, picture)
	})
	return encoded.Bytes(), err
}

// bitmapPicture convertit une image de Windows à transparence « prémultipliée » (chaque
// couleur déjà multipliée par l'opacité du point) en image ordinaire.
func bitmapPicture(bitmap uintptr) (*image.NRGBA, error) {
	var described gdiBitmap
	if size, _, _ := getObject.Call(bitmap, unsafe.Sizeof(described), uintptr(unsafe.Pointer(&described))); size == 0 {
		return nil, errors.New("dimensions de l'icône illisibles")
	}
	width, height := int(described.width), int(described.height)
	points, err := bitmapBits(bitmap, width, height)
	if err != nil {
		return nil, err
	}
	picture := image.NewNRGBA(image.Rect(0, 0, width, height))
	for i := 0; i < len(points); i += 4 {
		alpha := points[i+3]
		restore := func(value byte) byte {
			if alpha == 0 {
				return 0
			}
			return byte(min(255, int(value)*255/int(alpha)))
		}
		// Windows range les couleurs dans l'ordre bleu, vert, rouge.
		picture.Pix[i], picture.Pix[i+1], picture.Pix[i+2], picture.Pix[i+3] = restore(points[i+2]), restore(points[i+1]), restore(points[i]), alpha
	}
	return picture, nil
}
