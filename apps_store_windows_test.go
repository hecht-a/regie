//go:build windows

package main

import (
	"bytes"
	"image/png"
	"strings"
	"testing"
)

// La liste lue ici est celle du PC où tourne le test ; rien n'est ouvert, et les noms des
// applications ne sont pas affichés.
func TestStoreApplicationsOfThisPCAreListedWithTheirIcon(t *testing.T) {
	apps := packagedApps()
	t.Logf("%d application(s) du Microsoft Store sur ce PC", len(apps))
	if len(apps) == 0 {
		t.Skip("aucune application du Store sur ce PC : icône non essayée")
	}
	for _, app := range apps {
		if !strings.HasPrefix(app.ID, storeScope+":") || !strings.Contains(app.ID, "!") || app.Name == "" || app.path != appsFolderPrefix+strings.TrimPrefix(app.ID, storeScope+":") {
			t.Errorf("application du Store mal décrite (identifiant de %d caractères, nom de %d)", len(app.ID), len(app.Name))
		}
	}
	drawn := 0
	for _, app := range apps[:min(len(apps), 5)] {
		icon, err := appIcon(app.path)
		if err != nil {
			continue
		}
		picture, err := png.Decode(bytes.NewReader(icon))
		if err != nil || picture.Bounds().Dx() != servedIconSize {
			t.Errorf("icône inattendue : %v, largeur %d", err, picture.Bounds().Dx())
			continue
		}
		// Une icône entièrement transparente serait un bouton vide.
		for y := 0; y < servedIconSize && drawn == 0; y++ {
			for x := 0; x < servedIconSize; x++ {
				if _, _, _, alpha := picture.At(x, y).RGBA(); alpha != 0 {
					drawn++
					break
				}
			}
		}
	}
	if drawn == 0 {
		t.Error("aucune des premières applications du Store n'a d'icône lisible")
	}
	// La liste complète du lanceur les contient, sans doublon de nom.
	all, err := newLauncher().Apps()
	if err != nil {
		t.Fatal(err)
	}
	seen := map[string]bool{}
	store := 0
	for _, app := range all {
		key := strings.ToLower(app.Name)
		if seen[key] {
			t.Errorf("une application figure deux fois dans la liste")
		}
		seen[key] = true
		if strings.HasPrefix(app.ID, storeScope+":") {
			store++
		}
	}
	t.Logf("%d application(s) en tout dans la liste, dont %d du Store", len(all), store)
}
