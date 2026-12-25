package main

import (
	"math"
	"time"
)

// État du PC : la charge du processeur et la mémoire occupée, affichées dans un coin de
// la télécommande pour savoir d'un coup d'œil si le PC peine.

const systemInterval = 2 * time.Second // entre deux mesures envoyées aux interfaces

// SystemUsage est une mesure, en pourcentages.
type SystemUsage struct {
	CPU    int `json:"cpu"`
	Memory int `json:"memory"`
}

// SystemMonitor mesure la charge du PC. Il rend faux quand il n'a rien à dire.
type SystemMonitor interface {
	Usage() (SystemUsage, bool)
}

// noMonitor tient lieu de mesure là où il n'y en a pas (hors Windows).
type noMonitor struct{}

func (noMonitor) Usage() (SystemUsage, bool) { return SystemUsage{}, false }

// demoMonitor invente une charge qui respire doucement.
type demoMonitor struct{ started time.Time }

func (d *demoMonitor) Usage() (SystemUsage, bool) {
	elapsed := time.Since(d.started).Seconds()
	return SystemUsage{CPU: int(math.Round(18 + 12*math.Sin(elapsed/7))), Memory: int(math.Round(46 + 4*math.Sin(elapsed/31)))}, true
}
