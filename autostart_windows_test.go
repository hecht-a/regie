package main

import "testing"

// Lecture seule : le registre de la machine qui fait tourner les tests n'est pas modifié.

func TestARegistryTextIsReadBack(t *testing.T) {
	data, err := readRegistryValue("Environment", "TEMP")
	if err != nil {
		t.Fatal(err)
	}
	if registryString(data) == "" {
		t.Error("la variable TEMP de l'utilisateur devrait se lire")
	}
}

func TestAMissingRegistryValueReadsAsAbsent(t *testing.T) {
	for _, target := range [][2]string{
		{runKey, "RegieValeurAbsentePourLeTest"},
		{`Software\RegieCleAbsentePourLeTest`, "valeur"},
	} {
		if data, err := readRegistryValue(target[0], target[1]); err != nil || data != nil {
			t.Errorf(`%s\%s : %d octets, erreur %v ; attendu absent, sans erreur`, target[0], target[1], len(data), err)
		}
	}
}

func TestTheStartupEntryOfThisMachineIsReadable(t *testing.T) {
	if _, err := readAutostart(); err != nil {
		t.Fatal(err)
	}
	if _, err := newAutostart(`C:\nulle-part\regie.exe`).State(); err != nil {
		t.Fatal(err)
	}
}
