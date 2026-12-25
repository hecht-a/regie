//go:build windows

package main

import (
	"testing"
	"time"
	"unsafe"
)

func TestSystemMonitorMeasuresThisPC(t *testing.T) {
	if size := unsafe.Sizeof(memoryStatusEx{}); size != 64 {
		t.Fatalf("taille de MEMORYSTATUSEX : %d octets ; attendu 64", size)
	}
	monitor := newSystemMonitor()
	if _, ok := monitor.Usage(); ok {
		t.Error("la première mesure n'a pas d'écart : elle ne doit rien annoncer")
	}
	time.Sleep(300 * time.Millisecond)
	usage, ok := monitor.Usage()
	if !ok {
		t.Fatal("la seconde mesure doit donner la charge du PC")
	}
	if usage.CPU < 0 || usage.CPU > 100 || usage.Memory < 1 || usage.Memory > 100 {
		t.Errorf("mesure hors limites : %+v", usage)
	}
}
