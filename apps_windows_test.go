//go:build windows

package main

import (
	"bytes"
	"image"
	"image/png"
	"os"
	"path/filepath"
	"testing"
	"time"
)

// Ces tests s'adressent au vrai Windows : ils ne tournent que sur un PC, pas dans la CI
// (qui teste sous Linux). Pour les lancer depuis une autre machine :
//
//	GOOS=windows go test -c -o regie.test.exe . && regie.test.exe -test.run 'StartMenu|ShellOpen|Icon' -test.v
//
// REGIE_ICON_DUMP=<dossier> y dépose les icônes extraites, pour les regarder.

func TestStartMenuShortcutsHaveIcons(t *testing.T) {
	launcher := newLauncher()
	apps, err := launcher.Apps()
	if err != nil {
		t.Fatal(err)
	}
	if len(apps) == 0 {
		t.Skip("menu Démarrer vide")
	}
	dump := os.Getenv("REGIE_ICON_DUMP")
	large, small := 0, 0
	for position, app := range apps[:min(len(apps), 40)] {
		encoded, err := launcher.Icon(app.ID)
		if err != nil {
			t.Errorf("icône de l'application n° %d : %v", position, err)
			continue
		}
		picture, err := png.Decode(bytes.NewReader(encoded))
		if err != nil {
			t.Errorf("icône n° %d illisible : %v", position, err)
			continue
		}
		size := picture.Bounds().Dx()
		if size != picture.Bounds().Dy() || (size != servedIconSize && size != 48) {
			t.Errorf("icône n° %d : %d × %d", position, size, picture.Bounds().Dy())
		}
		if size == servedIconSize {
			large++
		} else {
			small++
		}
		visible, straight := 0, 0
		for _, point := range pixels(picture) {
			if point[3] > 0 {
				visible++
			}
			// Une couleur plus forte que l'opacité prouve que les couleurs ne sont pas prémultipliées.
			if point[3] > 0 && point[3] < 255 && max(point[0], point[1], point[2]) > point[3] {
				straight++
			}
		}
		if visible == 0 {
			t.Errorf("icône n° %d entièrement transparente", position)
		}
		if dump != "" {
			t.Logf("icône %02d : %d px, %d points visibles, %d points non prémultipliés", position, size, visible, straight)
			if err := os.WriteFile(filepath.Join(dump, "icone-"+string(rune('a'+position/26))+string(rune('a'+position%26))+".png"), encoded, 0o644); err != nil {
				t.Error(err)
			}
		}
	}
	t.Logf("%d applications dans le menu Démarrer ; icônes lues : %d grandes, %d petites", len(apps), large, small)
}

func pixels(picture image.Image) [][4]uint8 {
	converted, ok := picture.(*image.NRGBA)
	if !ok {
		return nil
	}
	points := make([][4]uint8, 0, len(converted.Pix)/4)
	for i := 0; i < len(converted.Pix); i += 4 {
		points = append(points, [4]uint8(converted.Pix[i:i+4]))
	}
	return points
}

func TestIconHelpersTellSmallIconsApartAndHalveLargeOnes(t *testing.T) {
	small := image.NewNRGBA(image.Rect(0, 0, 256, 256))
	for y := range 48 {
		for x := range 48 {
			small.Pix[small.PixOffset(x, y)+3] = 255
		}
	}
	full := image.NewNRGBA(image.Rect(0, 0, 256, 256))
	for i := 0; i < len(full.Pix); i += 4 {
		full.Pix[i], full.Pix[i+3] = 200, 255
	}
	if !isSmallIcon(small) || isSmallIcon(full) || !isSmallIcon(image.NewNRGBA(image.Rect(0, 0, 256, 256))) {
		t.Error("une icône de 48 px dans un coin (ou vide) est petite, une icône pleine ne l'est pas")
	}
	half := halve(full)
	if half.Bounds().Dx() != servedIconSize || half.Pix[0] != 200 || half.Pix[3] != 255 {
		t.Errorf("réduction : %d px, premier point %v", half.Bounds().Dx(), half.Pix[:4])
	}
}

// Un fichier de commandes tient lieu d'application : il laisse un témoin puis se ferme.
func TestShellOpenRunsTheTargetLikeADoubleClick(t *testing.T) {
	directory := t.TempDir()
	witness := filepath.Join(directory, "ouvert.txt")
	script := filepath.Join(directory, "temoin.cmd")
	if err := os.WriteFile(script, []byte("@echo ok> \"%~dp0ouvert.txt\"\r\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := shellOpen(script); err != nil {
		t.Fatal(err)
	}
	for range 50 {
		if _, err := os.Stat(witness); err == nil {
			return
		}
		time.Sleep(100 * time.Millisecond)
	}
	t.Error("le fichier ouvert n'a pas été exécuté")
}

func TestShellOpenReportsAMissingTarget(t *testing.T) {
	if err := shellOpen(filepath.Join(t.TempDir(), "absent.lnk")); err == nil {
		t.Error("ouvrir un fichier absent doit échouer, sans fenêtre d'erreur")
	}
}
