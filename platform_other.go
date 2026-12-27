//go:build !windows

package main

import (
	"errors"
	"fmt"
)

// Hors Windows, seul le mode --demo fonctionne : il sert à développer l'interface.
var errWindowsOnly = errors.New("disponible uniquement sous Windows (utiliser --demo ailleurs)")

func openRemote(string) (Remote, error) { return nil, errWindowsOnly }
func installAutostart() error           { return errWindowsOnly }
func uninstallAutostart() error         { return errWindowsOnly }
func newAutostart(string) Autostart     { return noAutostart{} }
func repairAutostart(string)            {}
func openBrowser(url string)            { fmt.Println("Ouvrir :", url) }
func showMessage(title, text string)    { fmt.Printf("%s : %s\n", title, text) }
func runTray(trayActions)               {}
func newLauncher() Launcher             { return noLauncher{} }
func newMediaKeys() MediaKeys           { return noMediaKeys{} }
func newSystemMonitor() SystemMonitor   { return noMonitor{} }
func newAppMixer() AppMixer             { return noAppMixer{} }
func newPlayer() NowPlaying             { return noPlayer{} }

// Hors Windows, pas de relance : la mise à jour automatique est désactivée.
func newRestart(string, func()) func() error { return nil }
