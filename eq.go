package main

import (
	"context"
	"errors"
	"fmt"
	"math"
	"strings"
)

// Égaliseur paramétrique : six bandes par voie, sur les entrées matérielles de Potato et
// sur les sorties à partir de Banana. Chaque bande a un type de filtre, une fréquence, un
// gain et une largeur. Les bandes se lisent à la demande, quand on ouvre l'éditeur : elles
// sont trop nombreuses pour être relues à chaque changement du mixeur.
//
// Dans Voicemeeter, une bande se règle canal par canal (gauche, droite… jusqu'à huit pour
// une sortie). Régie écrit la même bande sur tous les canaux de la voie, et lit le premier.

const (
	eqCells         = 6
	eqStripChannels = 2 // une entrée matérielle est stéréo
	eqBusChannels   = 8
	eqTypeMax       = 6 // 0 cloche, 1 réjecteur, 2 passe-bande, 3 passe-bas, 4 passe-haut, 5 plateau grave, 6 plateau aigu
	eqFreqMin       = 20.0
	eqFreqMax       = 20000.0
	eqGainMax       = 12.0
	eqQMin          = 1.0
	eqQMax          = 100.0
)

// EQCell est une bande de l'égaliseur.
type EQCell struct {
	On   bool    `json:"on"`
	Type int     `json:"type"`
	Freq float64 `json:"f"`    // en hertz
	Gain float64 `json:"gain"` // en dB
	Q    float64 `json:"q"`
}

func (c EQCell) normalized() (EQCell, error) {
	for _, value := range []float64{c.Freq, c.Gain, c.Q} {
		if math.IsNaN(value) || math.IsInf(value, 0) {
			return c, errors.New("bande invalide")
		}
	}
	c.Type = min(eqTypeMax, max(0, c.Type))
	c.Freq = math.Round(min(eqFreqMax, max(eqFreqMin, c.Freq)))
	c.Gain = roundTenth(min(eqGainMax, max(-eqGainMax, c.Gain)))
	c.Q = roundTenth(min(eqQMax, max(eqQMin, c.Q)))
	return c, nil
}

// eqPrefix rend le début des paramètres de l'égaliseur d'une voie et le nombre de canaux
// à écrire. Une voie a un égaliseur à bandes quand elle a son interrupteur (réglage « eq »).
func (l Layout) eqPrefix(target string, index int) (prefix string, channels int, err error) {
	specs, count, physical, known := l.controls(target)
	spec, has := findControl(specs, "eq")
	if !known || index < 0 || index >= count || !has || !spec.fits(index, physical) {
		return "", 0, fmt.Errorf("cette voie n'a pas d'égaliseur à bandes : %s %d", target, index)
	}
	if target == "bus" {
		return fmt.Sprintf("Bus[%d].EQ", index), eqBusChannels, nil
	}
	return fmt.Sprintf("Strip[%d].EQ", index), eqStripChannels, nil
}

func eqCellParam(prefix string, channel, cell int, field string) string {
	return fmt.Sprintf("%s.channel[%d].cell[%d].%s", prefix, channel, cell, field)
}

// readEQ lit les six bandes sur le premier canal de la voie.
func readEQ(remote Remote, prefix string) ([]EQCell, error) {
	cells := make([]EQCell, eqCells)
	for k := range cells {
		var values [5]float32
		for position, field := range []string{"on", "type", "f", "gain", "q"} {
			value, err := remote.Float(eqCellParam(prefix, 0, k, field))
			if err != nil {
				return nil, err
			}
			values[position] = value
		}
		cell := EQCell{On: values[0] != 0, Type: int(math.Round(float64(values[1]))), Freq: float64(values[2]), Gain: float64(values[3]), Q: float64(values[4])}
		cells[k], _ = cell.normalized()
	}
	return cells, nil
}

// eqCellScript écrit une bande sur tous les canaux de la voie.
func eqCellScript(prefix string, channels, k int, cell EQCell) string {
	var script strings.Builder
	for channel := range channels {
		fmt.Fprintf(&script, "%s=%d;%s=%d;%s=%.0f;%s=%.1f;%s=%.1f;",
			eqCellParam(prefix, channel, k, "on"), bit(cell.On),
			eqCellParam(prefix, channel, k, "type"), cell.Type,
			eqCellParam(prefix, channel, k, "f"), cell.Freq,
			eqCellParam(prefix, channel, k, "gain"), cell.Gain,
			eqCellParam(prefix, channel, k, "q"), cell.Q)
	}
	return script.String()
}

// EQ donne les six bandes de l'égaliseur d'une voie.
func (h *Hub) EQ(ctx context.Context, target string, index int) ([]EQCell, error) {
	var cells []EQCell
	err := h.do(ctx, func() error {
		if !h.connected {
			return ErrNoServer
		}
		prefix, _, err := h.layout.eqPrefix(target, index)
		if err != nil {
			return invalid(err)
		}
		if cells, err = readEQ(h.remote, prefix); err != nil {
			if errors.Is(err, ErrNoServer) {
				return h.failed(err)
			}
			// Une version ancienne de Voicemeeter a l'égaliseur sans donner ses bandes.
			return invalid(errors.New("ce Voicemeeter ne donne pas les bandes de son égaliseur"))
		}
		return nil
	})
	return cells, err
}

// SetEQCell règle une bande de l'égaliseur d'une voie ; les valeurs sont bornées ici.
func (h *Hub) SetEQCell(ctx context.Context, target string, index, k int, cell EQCell) error {
	return h.do(ctx, func() error {
		if !h.connected {
			return ErrNoServer
		}
		prefix, channels, err := h.layout.eqPrefix(target, index)
		if err != nil {
			return invalid(err)
		}
		if k < 0 || k >= eqCells {
			return invalid(fmt.Errorf("bande inconnue : %d", k))
		}
		if cell, err = cell.normalized(); err != nil {
			return invalid(err)
		}
		return h.run(eqCellScript(prefix, channels, k, cell))
	})
}
