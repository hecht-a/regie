package main

import (
	"context"
	"fmt"
	"strings"
	"time"
)

// Ce que l'icône de la zone de notification propose et ce qu'elle dit. La fenêtre cachée
// et le menu Win32 sont dans tray_windows.go.

// pairingFragment ouvre l'interface sur le QR code en grand.
const pairingFragment = "#appairage"

const trayApplyTimeout = 5 * time.Minute // téléchargement compris

// trayActions est ce dont l'icône a besoin pour agir.
type trayActions struct {
	openURL   string          // l'interface, sur ce PC
	links     func() []string // les liens à ouvrir sur les autres appareils
	autostart Autostart
	updater   *Updater
	announce  bool // dire par une bulle que Régie est lancée : le navigateur ne s'ouvre pas
	quit      func()
}

// Entrées du menu du clic droit.
const (
	trayOpen = iota + 1
	trayPair
	trayLink
	trayAutostart
	trayUpdate
	trayQuit
)

// trayItem est une ligne du menu ; sans texte, un séparateur.
type trayItem struct {
	ID      uintptr
	Text    string
	Checked bool
	Grayed  bool
}

// trayMenu compose le menu. Le lancement à l'ouverture de session n'y figure que là où
// il existe ; il est coché quand il est actif.
func trayMenu(state AutostartState) []trayItem {
	items := []trayItem{
		{Text: appTitle + " " + version, Grayed: true},
		{},
		{ID: trayOpen, Text: "Ouvrir dans le navigateur"},
		{ID: trayPair, Text: "Afficher le QR code"},
		{ID: trayLink, Text: "Afficher et copier le lien"},
		{},
	}
	if state != autostartUnknown {
		items = append(items, trayItem{ID: trayAutostart, Text: "Lancer à l'ouverture de session", Checked: state == autostartOn})
	}
	return append(items, trayItem{ID: trayUpdate, Text: "Vérifier les mises à jour"}, trayItem{}, trayItem{ID: trayQuit, Text: "Quitter"})
}

// linkMessage est ce que « Afficher et copier le lien » montre.
func linkMessage(links []string, copied bool) string {
	if len(links) == 0 {
		return "Aucune adresse à proposer : ce PC n'est relié à aucun réseau."
	}
	text := "Lien à ouvrir sur la tablette ou le téléphone, sur le même réseau :\n\n" + strings.Join(links, "\n")
	if copied {
		text += "\n\nIl est copié dans le presse-papiers."
	}
	return text + "\n\nGarde-le entier : il contient le code d'accès."
}

// updateOffer dit quoi annoncer après une vérification, et s'il y a une version à installer.
func updateOffer(status UpdateStatus, err error) (text string, available bool) {
	switch {
	case err != nil:
		return "Vérification impossible : " + err.Error(), false
	case !status.Enabled:
		return "Mise à jour automatique indisponible : " + status.Reason + ".", false
	case status.Available:
		return fmt.Sprintf("La version %s est disponible (version installée : %s).\n\nL'installer maintenant ? Régie redémarre, la connexion se coupe quelques secondes.", status.Latest, status.Current), true
	}
	return fmt.Sprintf("Régie est à jour (version %s).", status.Current), false
}

// checkUpdate pose la question à GitHub, puis installe la nouvelle version si
// l'utilisateur le veut. `tell` affiche un message, `ask` attend un oui ou un non.
func (actions trayActions) checkUpdate(tell func(string), ask func(string) bool) {
	ctx, cancel := context.WithTimeout(context.Background(), trayApplyTimeout)
	defer cancel()
	text, available := updateOffer(actions.updater.Check(ctx, true))
	if !available {
		tell(text)
		return
	}
	if !ask(text) {
		return
	}
	// Installée, la nouvelle version démarre et celle-ci s'arrête : rien de plus à dire.
	if _, err := actions.updater.Apply(ctx); err != nil {
		tell("Mise à jour impossible : " + err.Error())
	}
}

// toggleAutostart active le lancement à l'ouverture de session, ou le retire.
func (actions trayActions) toggleAutostart(state AutostartState) error {
	return actions.autostart.Set(state != autostartOn)
}
