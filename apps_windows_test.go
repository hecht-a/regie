//go:build windows

package main

import (
	"bytes"
	"image"
	"image/png"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// Ces tests s'adressent au vrai Windows : ils ne tournent que sur un PC, pas dans la CI
// (qui teste sous Linux). Pour les lancer depuis une autre machine :
//
//	GOOS=windows go test -c -o regie.test.exe . && regie.test.exe -test.run 'StartMenu|ShellOpen|Icon|Shortcut|OpenApplication' -test.v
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

func TestShortcutTargetReadsTheProgramBehindAStartMenuShortcut(t *testing.T) {
	programs := 0
	for _, shortcut := range listShortcuts(newLauncher().(*startMenuLauncher).roots) {
		if !strings.EqualFold(filepath.Ext(shortcut.path), ".lnk") {
			continue
		}
		var program string
		err := onShellThread(func() (err error) {
			program, _, err = shortcutTarget(shortcut.path)
			return err
		})
		if err != nil || !strings.EqualFold(filepath.Ext(program), ".exe") {
			continue // un dossier, un lien web, une application du Store
		}
		if _, err := os.Stat(program); err == nil {
			programs++
		}
	}
	if programs == 0 {
		t.Error("aucun raccourci du menu Démarrer ne mène à un programme présent sur le disque")
	}
	t.Logf("%d raccourcis mènent à un programme présent sur le disque", programs)
}

func TestShortcutProgramRecognisesTheApplicationBehindAShortcut(t *testing.T) {
	const discord = `C:\Users\moi\AppData\Local\Discord\app-1.0.9\Discord.exe`
	const launcher = `C:\Users\moi\AppData\Local\Discord\Update.exe`
	cases := []struct {
		name               string
		program, arguments string
		running            string
		want               bool
	}{
		{"programme sans argument", `C:\Outils\Notes.exe`, "", `c:\outils\notes.exe`, true},
		{"un autre programme", `C:\Outils\Notes.exe`, "", `C:\Outils\Autre.exe`, false},
		{"lanceur Squirrel", launcher, "--processStart Discord.exe", discord, true},
		{"lanceur Squirrel, nom entre guillemets et suite", launcher, `--processStart "Discord.exe" --process-start-args "--start-minimized"`, discord, true},
		{"le lanceur lui-même n'est pas l'application", launcher, "--processStart Discord.exe", launcher, false},
		{"même nom, autre dossier", launcher, "--processStart Discord.exe", `C:\Ailleurs\Discord.exe`, false},
		{"autre programme du même dossier", launcher, "--processStart Discord.exe", `C:\Users\moi\AppData\Local\Discord\app-1.0.9\Autre.exe`, false},
	}
	for _, test := range cases {
		t.Run(test.name, func(t *testing.T) {
			matches := shortcutProgram(test.program, test.arguments)
			if matches == nil {
				t.Fatal("ce raccourci aurait dû désigner un programme")
			}
			if got := matches(test.running); got != test.want {
				t.Errorf("matches(%q) = %v, attendu %v", test.running, got, test.want)
			}
		})
	}
	// Ces raccourcis ne disent pas quelle fenêtre est la leur : l'application est relancée.
	unknown := map[string][2]string{
		"navigateur et son application web": {`C:\Navigateur\nav.exe`, "--app-id=abc"},
		"lanceur sans nom de programme":     {launcher, "--processStart"},
		"lanceur visant un chemin":          {launcher, `--processStart ..\Autre\Autre.exe`},
		"document":                          {`C:\Docs\lisezmoi.txt`, ""},
	}
	for name, shortcut := range unknown {
		if shortcutProgram(shortcut[0], shortcut[1]) != nil {
			t.Errorf("%s : aucune fenêtre ne devrait être cherchée", name)
		}
	}
}

// Ce test ouvre la Table des caractères de Windows un instant : réduite dans la barre
// des tâches, elle doit revenir à l'écran, devant les autres fenêtres.
// Une application rangée dans la zone de notification n'a plus de fenêtre visible. La
// relancer lui fait rouvrir la sienne, mais sans le droit de passer devant : c'est Régie
// qui doit l'y amener dès qu'elle paraît.
func TestAWindowShownAfterTheLaunchIsBroughtForward(t *testing.T) {
	program := filepath.Join(os.Getenv("SystemRoot"), "System32", "charmap.exe")
	if _, err := os.Stat(program); err != nil {
		t.Skip("Table des caractères absente de ce PC")
	}
	matches := sameProgram(program)
	if appWindow(matches) != 0 {
		t.Skip("la Table des caractères est déjà ouverte : le test ne touche pas à une fenêtre qu'il n'a pas ouverte")
	}
	previous, _, _ := getForegroundWindow.Call()
	command := exec.Command(program)
	if err := command.Start(); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		_ = command.Process.Kill()
		if previous != 0 {
			showAppWindow(previous)
		}
	})
	var window uintptr
	for range 50 {
		if window = appWindow(matches); window != 0 {
			break
		}
		time.Sleep(100 * time.Millisecond)
	}
	if window == 0 {
		t.Fatal("la fenêtre de l'application ouverte n'a pas été trouvée")
	}
	const hide, showWithoutActivating = 0, 4
	showWindow.Call(window, hide)
	if previous != 0 {
		showAppWindow(previous)
	}
	if appWindow(matches) != 0 {
		t.Fatal("une fenêtre cachée ne devrait pas être trouvée")
	}
	if bringForwardWhenShown(matches, 3*launchPoll) {
		t.Error("aucune fenêtre n'est visible : rien ne devait être ramené")
	}

	shown := make(chan bool)
	go func() { shown <- bringForwardWhenShown(matches, 5*time.Second) }()
	time.Sleep(2 * launchPoll)
	showWindow.Call(window, showWithoutActivating) // elle revient, derrière les autres

	if !<-shown {
		t.Fatal("la fenêtre revenue n'a pas été vue")
	}
	time.Sleep(300 * time.Millisecond)
	if front, _, _ := getForegroundWindow.Call(); front != window {
		t.Error("la fenêtre revenue n'est pas passée devant les autres")
	}
}

func TestAnOpenApplicationIsBroughtBackToTheScreen(t *testing.T) {
	program := filepath.Join(os.Getenv("SystemRoot"), "System32", "charmap.exe")
	if _, err := os.Stat(program); err != nil {
		t.Skip("Table des caractères absente de ce PC")
	}
	if appWindow(sameProgram(program)) != 0 {
		t.Skip("la Table des caractères est déjà ouverte : le test ne touche pas à une fenêtre qu'il n'a pas ouverte")
	}
	previous, _, _ := getForegroundWindow.Call()
	command := exec.Command(program)
	if err := command.Start(); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		_ = command.Process.Kill()
		if previous != 0 {
			showAppWindow(previous) // la fenêtre où l'on travaillait reprend la main
		}
	})
	var window uintptr
	for range 50 {
		if window = appWindow(sameProgram(program)); window != 0 {
			break
		}
		time.Sleep(100 * time.Millisecond)
	}
	if window == 0 {
		t.Fatal("la fenêtre de l'application ouverte n'a pas été trouvée")
	}
	// Un raccourci de lanceur Squirrel, posé un dossier plus haut, désigne la même fenêtre.
	launcher := filepath.Join(os.Getenv("SystemRoot"), "Update.exe")
	if found := appWindow(shortcutProgram(launcher, "--processStart charmap.exe")); found != window {
		t.Errorf("fenêtre trouvée par le raccourci du lanceur : %#x, attendu %#x", found, window)
	}
	const minimize = 6
	showWindow.Call(window, minimize)
	if minimized, _, _ := isIconic.Call(window); minimized == 0 {
		t.Fatal("la fenêtre aurait dû être réduite")
	}
	if previous != 0 {
		showAppWindow(previous) // une autre fenêtre est devant, comme pendant un usage normal
	}

	showAppWindow(window)

	time.Sleep(300 * time.Millisecond)
	if minimized, _, _ := isIconic.Call(window); minimized != 0 {
		t.Error("la fenêtre est restée réduite")
	}
	if front, _, _ := getForegroundWindow.Call(); front != window {
		t.Error("la fenêtre n'est pas passée devant les autres")
	}
}
