//go:build windows

package main

import (
	"math"
	"syscall"
	"unsafe"
)

var (
	getSystemTimes       = kernel32.NewProc("GetSystemTimes")
	globalMemoryStatusEx = kernel32.NewProc("GlobalMemoryStatusEx")
)

// memoryStatusEx reprend MEMORYSTATUSEX ; seule la part de mémoire occupée nous sert.
type memoryStatusEx struct {
	length uint32
	load   uint32 // pourcentage de mémoire physique occupée
	_      [7]uint64
}

// systemMonitor mesure la charge du processeur entre deux appels : Windows ne donne que
// des temps cumulés depuis le démarrage.
type systemMonitor struct {
	idle, total uint64
	primed      bool
}

func newSystemMonitor() SystemMonitor { return &systemMonitor{} }

func ticks(moment syscall.Filetime) uint64 {
	return uint64(moment.HighDateTime)<<32 | uint64(moment.LowDateTime)
}

func (m *systemMonitor) Usage() (SystemUsage, bool) {
	var idle, kernel, user syscall.Filetime
	if ok, _, _ := getSystemTimes.Call(uintptr(unsafe.Pointer(&idle)), uintptr(unsafe.Pointer(&kernel)), uintptr(unsafe.Pointer(&user))); ok == 0 {
		return SystemUsage{}, false
	}
	// Le temps « noyau » de Windows comprend le temps d'inactivité.
	idleNow, totalNow := ticks(idle), ticks(kernel)+ticks(user)
	idleSpent, totalSpent := idleNow-m.idle, totalNow-m.total
	primed := m.primed
	m.idle, m.total, m.primed = idleNow, totalNow, true

	memory := memoryStatusEx{}
	memory.length = uint32(unsafe.Sizeof(memory))
	if ok, _, _ := globalMemoryStatusEx.Call(uintptr(unsafe.Pointer(&memory))); ok == 0 {
		return SystemUsage{}, false
	}
	if !primed || totalSpent == 0 || idleSpent > totalSpent {
		return SystemUsage{}, false // première mesure : il faut un écart pour parler de charge
	}
	cpu := int(math.Round(100 * (1 - float64(idleSpent)/float64(totalSpent))))
	return SystemUsage{CPU: min(100, max(0, cpu)), Memory: int(min(100, memory.load))}, true
}
