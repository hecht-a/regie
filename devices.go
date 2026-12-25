package main

import (
	"context"
	"errors"
	"fmt"
	"slices"
)

// Périphériques audio du PC. Une entrée ou une sortie matérielle de Voicemeeter se
// branche sur l'un d'eux ; la télécommande choisit dans la liste que Voicemeeter donne
// lui-même, jamais un nom libre.

// Pilotes par lesquels Voicemeeter atteint un périphérique, dans l'ordre où on les propose.
const (
	driverWDM  = "wdm"
	driverMME  = "mme"
	driverKS   = "ks"
	driverASIO = "asio" // sur la sortie A1 seulement
)

var deviceDrivers = []string{driverWDM, driverMME, driverKS, driverASIO}

// Device est un périphérique audio, tel que Voicemeeter le propose dans ses menus.
type Device struct {
	Driver string `json:"driver"`
	Name   string `json:"name"`
}

// physicalPrefix rend le début des paramètres d'une voie matérielle : seules ces voies
// se branchent sur un périphérique.
func (l Layout) physicalPrefix(target string, index int) (string, error) {
	name, count := "Strip", len(l.PhysicalStrips)
	if target == "bus" {
		name, count = "Bus", len(l.PhysicalBuses)
	}
	if (target != "strip" && target != "bus") || index < 0 || index >= count {
		return "", fmt.Errorf("seule une voie matérielle a un périphérique : %s %d", target, index)
	}
	return fmt.Sprintf("%s[%d]", name, index), nil
}

// devicesFor liste les périphériques qu'une voie matérielle peut prendre, rangés par pilote.
func (h *Hub) devicesFor(target string, index int) ([]Device, error) {
	found, err := h.remote.Devices(target == "bus")
	if err != nil {
		return nil, h.failed(err)
	}
	devices := []Device{}
	for _, driver := range deviceDrivers {
		// Voicemeeter n'accepte un périphérique ASIO que sur sa première sortie.
		if driver == driverASIO && (target != "bus" || index != 0) {
			continue
		}
		for _, device := range found {
			if device.Driver == driver && device.Name != "" {
				devices = append(devices, device)
			}
		}
	}
	return devices, nil
}

// Devices donne les périphériques du PC proposés à une voie matérielle.
func (h *Hub) Devices(ctx context.Context, target string, index int) ([]Device, error) {
	var devices []Device
	err := h.do(ctx, func() error {
		if !h.connected {
			return ErrNoServer
		}
		if _, err := h.layout.physicalPrefix(target, index); err != nil {
			return invalid(err)
		}
		var err error
		devices, err = h.devicesFor(target, index)
		return err
	})
	return devices, err
}

// SetDevice branche une voie matérielle sur un périphérique de la liste, ou la débranche
// (nom vide). Un nom qui n'est pas dans la liste du PC est refusé.
func (h *Hub) SetDevice(ctx context.Context, target string, index int, driver, name string) error {
	return h.do(ctx, func() error {
		if !h.connected {
			return ErrNoServer
		}
		prefix, err := h.layout.physicalPrefix(target, index)
		if err != nil {
			return invalid(err)
		}
		if name == "" {
			driver = driverWDM // débrancher se fait par n'importe quel pilote
		} else {
			devices, err := h.devicesFor(target, index)
			if err != nil {
				return err
			}
			if !slices.Contains(devices, Device{Driver: driver, Name: name}) {
				return invalid(errors.New("ce périphérique n'est pas dans la liste du PC"))
			}
		}
		if err := h.remote.SetString(prefix+".device."+driver, name); err != nil {
			return h.failed(err)
		}
		h.refresh = true
		return nil
	})
}
