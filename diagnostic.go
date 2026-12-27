package main

import (
	"context"
	"errors"
	"fmt"
	"os"
	"regexp"
	"strconv"
	"strings"
)

// Diagnostic : ce que le Voicemeeter et le PC de l'utilisateur acceptent réellement.
// Régie est écrit d'après la documentation ; cette page dit, fonction par fonction, ce
// qui répond sur cette machine. Les essais d'écriture relisent un réglage puis le
// réécrivent à l'identique : rien ne change dans le mixage.

const (
	checkOK   = "ok"
	checkWarn = "warn" // la fonction manque ou n'existe pas sur cette édition : Régie s'en passe
	checkFail = "fail" // la fonction devrait marcher et ne marche pas

	logTailLines = 200 // dernières lignes du journal montrées dans l'interface
)

// Check est le résultat d'un essai.
type Check struct {
	Group  string `json:"group"`
	Name   string `json:"name"`
	Status string `json:"status"`
	Detail string `json:"detail,omitempty"`
}

func passed(group, name, detail string) Check {
	return Check{Group: group, Name: name, Status: checkOK, Detail: detail}
}

func failed(group, name string, err error) Check {
	return Check{Group: group, Name: name, Status: checkFail, Detail: err.Error()}
}

func missing(group, name, detail string) Check {
	return Check{Group: group, Name: name, Status: checkWarn, Detail: detail}
}

const (
	groupVoicemeeter = "Voicemeeter"
	groupWriting     = "Réglages réécrits à l'identique"
	groupPC          = "Le PC"
)

// Diagnose essaie chaque fonction de Régie sur ce Voicemeeter et ce PC.
func (h *Hub) Diagnose(ctx context.Context) ([]Check, error) {
	var checks []Check
	err := h.do(ctx, func() error {
		checks = append(checks, h.diagnoseMixer()...)
		if usage, measured := h.monitor.Usage(); measured {
			checks = append(checks, passed(groupPC, "Charge du processeur et mémoire", fmt.Sprintf("processeur %d %%, mémoire %d %%", usage.CPU, usage.Memory)))
		} else {
			checks = append(checks, missing(groupPC, "Charge du processeur et mémoire", "pas de mesure pour l'instant"))
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	// Le menu Démarrer et le mélangeur de Windows se lisent hors de la boucle du mixeur :
	// Windows peut y mettre un moment.
	if apps, err := h.launcher.Apps(); err != nil {
		checks = append(checks, failed(groupPC, "Applications du menu Démarrer", err))
	} else {
		checks = append(checks, passed(groupPC, "Applications du menu Démarrer", plural(len(apps), "application trouvée", "applications trouvées")))
	}
	if track, _, err := h.player.Current(""); err != nil {
		checks = append(checks, failed(groupPC, "Morceau en cours", err))
	} else if track.Found {
		checks = append(checks, passed(groupPC, "Morceau en cours", plural(len(track.Players), "lecteur s'annonce à Windows", "lecteurs s'annoncent à Windows")))
	} else {
		checks = append(checks, passed(groupPC, "Morceau en cours", "lisible ; aucun lecteur ne s'annonce pour l'instant"))
	}
	if apps, err := h.appMixer.Apps(); err != nil {
		checks = append(checks, failed(groupPC, "Mélangeur de volume de Windows", err))
	} else {
		checks = append(checks, passed(groupPC, "Mélangeur de volume de Windows", plural(len(apps), "application y joue du son", "applications y jouent du son")))
	}
	if check, known := diagnoseAutostart(h.autostart); known {
		checks = append(checks, check)
	}
	return checks, nil
}

func plural(count int, one, many string) string {
	if count < 2 {
		return fmt.Sprintf("%d %s", count, one)
	}
	return fmt.Sprintf("%d %s", count, many)
}

// diagnoseMixer essaie ce qui touche à Voicemeeter. À appeler dans la boucle du mixeur.
func (h *Hub) diagnoseMixer() []Check {
	if !h.connected {
		return []Check{failed(groupVoicemeeter, "Connexion", errors.New("Voicemeeter ne répond pas : est-il lancé sur le PC ?"))}
	}
	checks := []Check{passed(groupVoicemeeter, "Connexion", h.layout.Name)}
	if absent := h.remote.Missing(); len(absent) > 0 {
		checks = append(checks, missing(groupVoicemeeter, "Fonctions de la bibliothèque", "absentes de cette version : "+strings.Join(absent, ", ")))
	} else {
		checks = append(checks, passed(groupVoicemeeter, "Fonctions de la bibliothèque", "toutes présentes"))
	}
	read := len(h.layout.StripControls) + len(h.layout.BusControls)
	if len(h.dropped) > 0 {
		checks = append(checks, missing(groupVoicemeeter, "Traitements des voies", fmt.Sprintf("%d lus ; laissés de côté car illisibles : %s", read, strings.Join(h.dropped, ", "))))
	} else {
		checks = append(checks, passed(groupVoicemeeter, "Traitements des voies", fmt.Sprintf("%d lus, aucun refusé", read)))
	}
	if h.layout.RouteGains {
		checks = append(checks, passed(groupVoicemeeter, "Niveau par lien", "lisible"))
	} else {
		checks = append(checks, missing(groupVoicemeeter, "Niveau par lien", "pas sur ce Voicemeeter (Potato seulement)"))
	}
	if len(h.layout.Effects) > 0 {
		checks = append(checks, passed(groupVoicemeeter, "Effets partagés", plural(len(h.layout.Effects), "effet", "effets")))
	} else {
		checks = append(checks, missing(groupVoicemeeter, "Effets partagés", "pas sur ce Voicemeeter"))
	}
	checks = append(checks, h.diagnoseDevices(), h.diagnoseEQ())
	return append(checks, h.diagnoseWriting()...)
}

func (h *Hub) diagnoseDevices() Check {
	const name = "Périphériques audio"
	inputs, err := h.remote.Devices(false)
	if err != nil {
		return failed(groupVoicemeeter, name, err)
	}
	outputs, err := h.remote.Devices(true)
	if err != nil {
		return failed(groupVoicemeeter, name, err)
	}
	if _, err := h.remote.String("Strip[0].device.name"); err != nil {
		return missing(groupVoicemeeter, name, fmt.Sprintf("%d entrées et %d sorties listées, mais le périphérique d'une voie ne se lit pas", len(inputs), len(outputs)))
	}
	return passed(groupVoicemeeter, name, fmt.Sprintf("%d entrées et %d sorties listées", len(inputs), len(outputs)))
}

func (h *Hub) diagnoseEQ() Check {
	const name = "Bandes de l'égaliseur"
	for _, target := range []string{"strip", "bus"} {
		prefix, _, err := h.layout.eqPrefix(target, 0)
		if err != nil {
			continue
		}
		if _, err := readEQ(h.remote, prefix); err != nil {
			return missing(groupVoicemeeter, name, "l'égaliseur existe, mais ses bandes ne se lisent pas sur cette version")
		}
		return passed(groupVoicemeeter, name, "lisibles")
	}
	return missing(groupVoicemeeter, name, "pas d'égaliseur à bandes sur ce Voicemeeter")
}

// diagnoseWriting relit des réglages de la première entrée et les réécrit tels quels :
// Voicemeeter dit ainsi s'il accepte la commande, sans que rien ne change à l'oreille.
func (h *Hub) diagnoseWriting() []Check {
	var checks []Check
	rewrite := func(name, param string, decimals int) {
		value, err := h.remote.Float(param)
		if err == nil {
			err = h.remote.Run(param + "=" + strconv.FormatFloat(float64(value), 'f', decimals, 64) + ";")
		}
		if err != nil {
			checks = append(checks, failed(groupWriting, name, err))
			return
		}
		checks = append(checks, passed(groupWriting, name, "accepté"))
	}
	rewrite("Niveau d'une voie", "Strip[0].Gain", 1)
	rewrite("Coupure d'une voie", "Strip[0].Mute", 0)
	if len(h.layout.Routes) > 0 {
		rewrite("Lien d'une entrée vers une sortie", "Strip[0]."+h.layout.Routes[0], 0)
	}
	if h.layout.RouteGains {
		rewrite("Niveau d'un lien", routeGainParam(0, 0), 1)
	}
	for _, key := range []string{"comp", "colorX", "panX"} {
		if spec, has := findControl(h.layout.StripControls, key); has && spec.fits(0, len(h.layout.PhysicalStrips)) && len(spec.Choices) == 0 {
			rewrite(diagnosticControlNames[key], fmt.Sprintf(spec.Param, 0), spec.decimals())
		}
	}
	if prefix, _, err := h.layout.eqPrefix("strip", 0); err == nil {
		// Le premier canal seulement : le réécrire ailleurs effacerait un réglage différent à droite.
		rewrite("Bande d'égaliseur", eqCellParam(prefix, 0, 0, "gain"), 1)
	}
	const label = "Nom d'une voie"
	current, err := h.remote.String("Strip[0].Label")
	if err == nil {
		err = h.remote.SetString("Strip[0].Label", current)
	}
	if err != nil {
		checks = append(checks, failed(groupWriting, label, err))
	} else {
		checks = append(checks, passed(groupWriting, label, "accepté"))
	}
	h.refresh = true
	return checks
}

var diagnosticControlNames = map[string]string{"comp": "Compresseur", "colorX": "Pavé de couleur de voix", "panX": "Position dans l'espace"}

// Un code d'accès ne doit pas sortir du PC par le journal, même s'il n'y est pas écrit aujourd'hui.
var logSecret = regexp.MustCompile(tokenParam + `=[A-Za-z0-9_-]+`)

// logTail rend les dernières lignes du journal, sans code d'accès.
func logTail(path string) (string, error) {
	if path == "" {
		return "", errors.New("pas de journal dans ce mode")
	}
	content, err := os.ReadFile(path)
	if err != nil {
		return "", fmt.Errorf("journal illisible : %w", err)
	}
	lines := strings.Split(strings.TrimRight(string(content), "\r\n"), "\n")
	lines = lines[max(0, len(lines)-logTailLines):]
	return logSecret.ReplaceAllString(strings.Join(lines, "\n"), tokenParam+"=…"), nil
}
