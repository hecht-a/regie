//go:build windows

package main

import (
	"fmt"
	"unsafe"
)

// Codes des touches multimédia de Windows (VK_MEDIA_*).
var mediaVirtualKeys = map[string]uint16{
	mediaNext:      0xB0,
	mediaPrevious:  0xB1,
	mediaStop:      0xB2,
	mediaPlayPause: 0xB3,
}

// keyboardInput reprend INPUT pour une entrée de clavier. Elle a la taille de la
// variante la plus grande de l'union (celle de la souris), d'où le remplissage final.
type keyboardInput struct {
	kind       uint32
	_          uint32
	virtualKey uint16
	scanCode   uint16
	flags      uint32
	time       uint32
	_          uint32
	extra      uintptr
	_          [8]byte
}

// systemMediaKeys presse les touches par SendInput, comme un vrai clavier.
type systemMediaKeys struct{}

func newMediaKeys() MediaKeys { return systemMediaKeys{} }

func (systemMediaKeys) Press(name string) error {
	code, known := mediaVirtualKeys[name]
	if !known {
		return fmt.Errorf("touche multimédia inconnue : %q", name)
	}
	const keyboard, extendedKey, keyUp = 1, 0x1, 0x2
	inputs := [2]keyboardInput{
		{kind: keyboard, virtualKey: code, flags: extendedKey},
		{kind: keyboard, virtualKey: code, flags: extendedKey | keyUp},
	}
	sent, _, err := sendInput.Call(uintptr(len(inputs)), uintptr(unsafe.Pointer(&inputs[0])), unsafe.Sizeof(inputs[0]))
	if int(sent) != len(inputs) {
		return fmt.Errorf("touche multimédia refusée par Windows : %w", err)
	}
	return nil
}
