package main

import (
	"errors"
	"fmt"
	"log"
	"net"
	"net/http"
	"os"
	"runtime/debug"
	"strings"
	"sync"
	"time"
)

// Lancement à l'ouverture de session Windows. Régie s'inscrit parmi les programmes de
// démarrage de l'utilisateur ; ce fichier dit où en est cette inscription, et garde une
// trace de chaque démarrage. Le registre lui-même se lit et s'écrit dans platform_windows.go.

// AutostartState dit si Régie démarrera à la prochaine ouverture de session.
type AutostartState string

const (
	autostartOn        AutostartState = "on"        // inscrit, sur ce programme
	autostartOff       AutostartState = "off"       // pas inscrit
	autostartDisabled  AutostartState = "disabled"  // inscrit, mais désactivé dans Windows (Gestionnaire des tâches)
	autostartElsewhere AutostartState = "elsewhere" // inscrit, mais sur un autre fichier que celui qui tourne
	autostartUnknown   AutostartState = "unknown"   // hors Windows : rien à inscrire
)

// Autostart lit et règle le lancement à l'ouverture de session. Le programme inscrit est
// toujours celui qui tourne : une interface ne choisit ni fichier ni argument.
type Autostart interface {
	State() (AutostartState, error)
	Set(enabled bool) error
}

// autostartEntry est ce que Windows retient pour Régie.
type autostartEntry struct {
	Command  string // ligne de commande inscrite ; vide : rien d'inscrit
	Disabled bool   // désactivée par l'utilisateur dans Windows, l'inscription restant en place
}

// autostartCommand est la ligne inscrite : le programme, sans ouvrir le navigateur.
func autostartCommand(executable string) string {
	return fmt.Sprintf(`"%s" --background`, executable)
}

// commandExecutable extrait le programme d'une ligne de commande inscrite : ce qui est
// entre guillemets, sinon ce qui précède le premier espace.
func commandExecutable(command string) string {
	command = strings.TrimSpace(command)
	if rest, quoted := strings.CutPrefix(command, `"`); quoted {
		path, _, _ := strings.Cut(rest, `"`)
		return path
	}
	path, _, _ := strings.Cut(command, " ")
	return path
}

// state compare l'inscription au programme qui tourne. Windows ne distingue pas les
// majuscules dans un chemin.
func (entry autostartEntry) state(executable string) AutostartState {
	switch {
	case entry.Command == "":
		return autostartOff
	case !strings.EqualFold(commandExecutable(entry.Command), executable):
		return autostartElsewhere
	case entry.Disabled:
		return autostartDisabled
	}
	return autostartOn
}

// noAutostart : hors Windows, il n'y a rien à inscrire.
type noAutostart struct{}

func (noAutostart) State() (AutostartState, error) { return autostartUnknown, nil }
func (noAutostart) Set(bool) error {
	return errors.New("le lancement au démarrage n'existe que sous Windows")
}

// demoAutostart fait semblant : la démo ne touche pas au registre.
type demoAutostart struct {
	mu sync.Mutex
	on bool
}

func (d *demoAutostart) State() (AutostartState, error) {
	d.mu.Lock()
	defer d.mu.Unlock()
	if d.on {
		return autostartOn, nil
	}
	return autostartOff, nil
}

func (d *demoAutostart) Set(enabled bool) error {
	d.mu.Lock()
	defer d.mu.Unlock()
	d.on = enabled
	return nil
}

const groupStartup = "Démarrage"

// diagnoseAutostart dit, dans le diagnostic, si Régie démarrera avec le PC.
func diagnoseAutostart(autostart Autostart) (Check, bool) {
	const name = "Lancement à l'ouverture de session"
	state, err := autostart.State()
	if err != nil {
		return failed(groupStartup, name, err), true
	}
	switch state {
	case autostartOn:
		return passed(groupStartup, name, "actif : Régie démarre avec le PC"), true
	case autostartOff:
		return missing(groupStartup, name, "pas activé : l'interrupteur est plus haut dans cette rubrique"), true
	case autostartDisabled:
		return failed(groupStartup, name, errors.New("désactivé dans Windows (Gestionnaire des tâches, onglet Démarrage) : l'interrupteur de cette rubrique le réactive")), true
	case autostartElsewhere:
		return failed(groupStartup, name, errors.New("inscrit sur un autre fichier que celui qui tourne : l'interrupteur de cette rubrique le corrige")), true
	}
	return Check{}, false
}

// ───────────── Trace des démarrages ─────────────

const (
	logSizeMax   = 512 << 10 // au-delà, le journal repart de zéro au démarrage suivant
	servingProbe = time.Second
)

// openLog ouvre le journal à la suite de ce qu'il contient. Chaque lancement y laisse sa
// trace : celle du démarrage du PC n'est plus effacée par un lancement à la main, ni
// celle du programme en service par une seconde copie qui s'arrête aussitôt.
func openLog(path string) (*os.File, error) {
	flags := os.O_CREATE | os.O_WRONLY | os.O_APPEND
	if info, err := os.Stat(path); err == nil && info.Size() > logSizeMax {
		flags |= os.O_TRUNC
	}
	return os.OpenFile(path, flags, 0o600)
}

// startLog dirige le journal vers ce fichier, ainsi que la trace d'un arrêt brutal : le
// programme n'a pas de console, elle serait perdue.
func startLog(file *os.File, background, afterUpdate bool) {
	log.SetOutput(file)
	if err := debug.SetCrashOutput(file, debug.CrashOptions{}); err != nil {
		log.Printf("trace d'arrêt brutal indisponible : %v", err)
	}
	log.Printf("démarrage de Régie %s (sans fenêtre : %t, après mise à jour : %t)", version, background, afterUpdate)
}

// alreadyServing dit si un serveur web répond à cette adresse d'écoute : une autre copie
// de Régie, quand l'écoute vient d'être refusée. Sans hôte, c'est la machine elle-même.
// Toute réponse compte, quel qu'en soit le code : une version plus ancienne répond aussi.
func alreadyServing(host, port string) bool {
	if host == "" {
		host = "127.0.0.1"
	}
	client := http.Client{Timeout: servingProbe}
	response, err := client.Get("http://" + net.JoinHostPort(host, port) + "/")
	if err != nil {
		return false
	}
	_ = response.Body.Close()
	return true
}
