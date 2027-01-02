// Régie : télécommande web pour Voicemeeter. Sert une interface tactile sur le réseau
// local et relaie les réglages à Voicemeeter par son API Remote officielle.
package main

import (
	"context"
	"crypto/rand"
	"embed"
	"errors"
	"flag"
	"fmt"
	"io/fs"
	"log"
	"net"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"strings"
	"time"
)

// L'interface construite par Vite (voir web/) : `npm run build` la produit dans web/dist.
//
//go:embed web/dist
var embedded embed.FS

const (
	appName          = "regie"
	appTitle         = "Régie"
	legacyAppName    = "voicemeeter-remote-web" // nom du dossier de données avant le renommage
	defaultListen    = ":8787"
	defaultListenTLS = ":8788"
	tokenLength      = 10

	listenRetries    = 50
	listenRetryPause = 200 * time.Millisecond
	tokenAlphabet    = "abcdefghjkmnpqrstuvwxyz23456789" // sans caractères ambigus (l, 1, o, 0, i)
)

func main() {
	if err := run(); err != nil {
		log.Print(err)
		showMessage(appTitle, err.Error())
		os.Exit(1)
	}
}

func run() error {
	listen := flag.String("listen", defaultListen, "adresse d'écoute")
	listenTLS := flag.String("listen-tls", defaultListenTLS, "adresse d'écoute en HTTPS ; vide : pas de connexion sécurisée")
	demo := flag.Bool("demo", false, "simule Voicemeeter Potato (pour essayer l'interface)")
	background := flag.Bool("background", false, "démarre sans ouvrir le navigateur")
	install := flag.Bool("install", false, "lance la télécommande à chaque ouverture de session Windows")
	uninstall := flag.Bool("uninstall", false, "retire le lancement automatique")
	dllPath := flag.String("dll", "", "chemin de VoicemeeterRemote64.dll (détecté par défaut)")
	ipLinks := flag.Bool("ip-links", false, "affiche les liens par adresse IP plutôt que par nom en .local")
	afterUpdate := flag.Bool("after-update", false, "interne : relance qui suit une mise à jour")
	flag.Parse()

	switch {
	case *install:
		return reportAutostart(installAutostart(), "La télécommande se lancera à chaque ouverture de session.")
	case *uninstall:
		return reportAutostart(uninstallAutostart(), "Le lancement automatique est retiré.")
	}

	directory, err := dataDirectory()
	if err != nil {
		return err
	}
	logPath := filepath.Join(directory, "server.log")
	if logFile, err := openLog(logPath); err == nil {
		defer logFile.Close()
		startLog(logFile, *background, *afterUpdate)
	}
	token, firstRun, err := loadToken(filepath.Join(directory, "token"))
	if err != nil {
		return err
	}

	host, port, err := net.SplitHostPort(*listen)
	if err != nil {
		return fmt.Errorf("adresse d'écoute invalide : %w", err)
	}
	localURL := fmt.Sprintf("http://localhost:%s/?%s=%s", port, tokenParam, token)

	executable, err := os.Executable()
	if err != nil {
		return err
	}
	removePreviousExecutable(executable)

	listener, err := net.Listen("tcp", *listen)
	// Après une mise à jour, l'ancienne version met un instant à libérer le port.
	for attempt := 0; err != nil && *afterUpdate && attempt < listenRetries; attempt++ {
		time.Sleep(listenRetryPause)
		listener, err = net.Listen("tcp", *listen)
	}
	if err != nil {
		// Rien ne répond sur ce port : il n'est pas pris par une autre copie, Windows le
		// refuse. Le dire, plutôt que de s'arrêter sans un mot au démarrage du PC.
		if !alreadyServing(host, port) {
			return fmt.Errorf("écoute impossible sur le port %s : %w", port, err)
		}
		// Port occupé : la télécommande tourne déjà, on se contente de l'afficher.
		log.Print("Régie tourne déjà : cette copie s'arrête")
		if !*background {
			openBrowser(localURL)
		}
		return nil
	}

	var remote Remote = newDemoRemote()
	if !*demo {
		if remote, err = openRemote(*dllPath); err != nil {
			return err
		}
	}
	assets, err := fs.Sub(embedded, "web/dist")
	if err != nil {
		return err
	}

	// En mode démo, rien n'est enregistré : les essais ne touchent pas aux vrais réglages.
	var store ConfigStore
	if !*demo {
		store.path = filepath.Join(directory, "config.json")
	}
	hub, err := NewHub(remote, store)
	if err != nil {
		return err
	}
	// La démo n'ouvre aucune application : elle fait semblant, avec un faux menu Démarrer.
	hub.launcher, hub.media, hub.monitor, hub.appMixer, hub.player = newLauncher(), newMediaKeys(), newSystemMonitor(), newAppMixer(), newPlayer()
	hub.autostart = newAutostart(executable)
	hub.lights = newHueBridge(directory)
	if !*demo {
		repairAutostart(executable)
	}
	if *demo {
		hub.autostart = &demoAutostart{}
		hub.lights = newDemoLights()
		player := newDemoPlayer()
		hub.launcher, hub.media, hub.monitor, hub.appMixer = &demoLauncher{}, &demoMediaKeys{onPress: player.press}, &demoMonitor{started: time.Now()}, newDemoAppMixer()
		hub.player = player
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt)
	defer stop()
	go hub.Run(ctx)
	go hub.FollowPlayer(ctx, hub.player, trackInterval)
	go hub.FollowApps(ctx, appWatchInterval)
	go hub.FollowAppSounds(ctx, hub.appMixer, appSoundWatchInterval)
	go hub.FollowLights(ctx, lightsInterval)
	updater := NewUpdater(executable, newRestart(executable, stop))
	if *demo {
		updater.disabled = "le mode démo ne se met pas à jour"
	}
	// Le navigateur ne s'ouvre qu'au tout premier lancement, pour relier un appareil.
	// Ensuite Régie démarre dans la zone de notification, et une bulle le dit quand on
	// l'a lancée à la main.
	showInterface := !*background && firstRun
	go runTray(trayActions{
		openURL:   localURL,
		links:     func() []string { return pairingURLs(port, token, *ipLinks) },
		autostart: hub.autostart,
		updater:   updater,
		announce:  !*background && !firstRun,
		quit:      stop,
	})

	secure, secureListener := openHTTPS(directory, *listenTLS, *afterUpdate)
	server := &http.Server{
		Handler:           (&Server{hub: hub, updater: updater, token: token, port: port, assets: assets, ipLinks: *ipLinks, logPath: logPath, https: secure}).Handler(),
		ReadHeaderTimeout: 5 * time.Second,
	}
	go func() {
		<-ctx.Done()
		_ = server.Close()
	}()
	if secureListener != nil {
		// Le même serveur répond sur les deux ports : Close les ferme ensemble.
		go func() {
			if err := server.Serve(secureListener); !errors.Is(err, http.ErrServerClosed) {
				log.Printf("connexion sécurisée interrompue : %v", err)
			}
		}()
	}
	log.Printf("à l'écoute sur %s", listener.Addr())
	if showInterface {
		openBrowser(localURL)
	}
	if err := server.Serve(listener); !errors.Is(err, http.ErrServerClosed) {
		return err
	}
	<-hub.done
	return nil
}

// openHTTPS prépare la connexion sécurisée. C'est un plus : si le certificat ne peut pas être
// créé ou que le port est pris, Régie démarre quand même, en HTTP seul, et le journal dit pourquoi.
func openHTTPS(directory, address string, afterUpdate bool) (*httpsAccess, net.Listener) {
	if address == "" {
		return nil, nil
	}
	_, port, err := net.SplitHostPort(address)
	if err != nil {
		log.Printf("connexion sécurisée indisponible : adresse d'écoute invalide : %v", err)
		return nil, nil
	}
	identity, err := loadTLSIdentity(directory, localTLSHosts(), time.Now())
	if err != nil {
		log.Printf("connexion sécurisée indisponible : %v", err)
		return nil, nil
	}
	listener, err := newTLSListener(address, identity)
	// Après une mise à jour, l'ancienne version met un instant à libérer le port.
	for attempt := 0; err != nil && afterUpdate && attempt < listenRetries; attempt++ {
		time.Sleep(listenRetryPause)
		listener, err = newTLSListener(address, identity)
	}
	if err != nil {
		log.Printf("connexion sécurisée indisponible : %v", err)
		return nil, nil
	}
	log.Printf("connexion sécurisée à l'écoute sur %s", listener.Addr())
	return &httpsAccess{identity: identity, port: port}, listener
}

func reportAutostart(err error, success string) error {
	if err != nil {
		return err
	}
	showMessage(appTitle, success)
	return nil
}

func dataDirectory() (string, error) {
	base, err := os.UserConfigDir()
	if err != nil {
		return "", err
	}
	directory := filepath.Join(base, appName)
	// Reprise des réglages d'avant le renommage. Si l'ancien dossier ne peut pas être
	// renommé (ancienne version encore ouverte), on continue à s'en servir tel quel.
	legacy := filepath.Join(base, legacyAppName)
	if _, err := os.Stat(directory); errors.Is(err, fs.ErrNotExist) {
		if _, err := os.Stat(legacy); err == nil && os.Rename(legacy, directory) != nil {
			return legacy, nil
		}
	}
	return directory, os.MkdirAll(directory, 0o700)
}

// loadToken relit le code d'accès, ou en crée un au premier lancement ; `created` le dit.
func loadToken(path string) (token string, created bool, err error) {
	if content, err := os.ReadFile(path); err == nil {
		if token := strings.TrimSpace(string(content)); len(token) >= tokenLength {
			return token, false, nil
		}
	}
	random := make([]byte, tokenLength)
	if _, err := rand.Read(random); err != nil {
		return "", false, err
	}
	letters := make([]byte, tokenLength)
	for i, value := range random {
		letters[i] = tokenAlphabet[int(value)%len(tokenAlphabet)]
	}
	return string(letters), true, os.WriteFile(path, letters, 0o600)
}
