package main

import (
	"context"
	"errors"
	"slices"
	"strings"
	"sync"
)

// demoLights simule un pont Hue et une petite maison, pour essayer l'interface sans pont.
// Comme un vrai pont, il refuse de se relier tant que son bouton n'a pas été « pressé » :
// la première demande échoue, la suivante passe.
type demoLights struct {
	mu      sync.Mutex
	paired  bool
	pressed bool
	targets []LightTarget
	members map[string][]string // lampes de chaque groupe
	last    LightChange         // dernière commande reçue
	recall  SceneRecall         // façon dont la dernière scène a été rappelée
}

const demoBridgeHost = "192.168.1.50"

func demoID(number string) string { return "00000000-0000-4000-8000-0000000000" + number }

func newDemoLights() *demoLights {
	desk, screen, ceiling, floor := lightRefLight+demoID("11"), lightRefLight+demoID("12"), lightRefLight+demoID("13"), lightRefLight+demoID("14")
	home, office, lounge := lightRefGroup+demoID("01"), lightRefGroup+demoID("02"), lightRefGroup+demoID("03")
	return &demoLights{
		targets: []LightTarget{
			{Ref: home, Name: "Toute la maison", Kind: lightKindHome, On: true, Dimmable: true, Brightness: 60, Color: true, White: true},
			{Ref: office, Name: "Bureau", Kind: lightKindRoom, On: true, Dimmable: true, Brightness: 70, Color: true, White: true},
			{Ref: lounge, Name: "Salon", Kind: lightKindRoom, Dimmable: true, Brightness: 40, Color: true, White: true},
			{Ref: desk, Name: "Lampe du bureau", Kind: lightKindLight, On: true, Dimmable: true, Brightness: 80, Color: true, White: true, Mirek: 366, Effects: []string{"candle", "fire", "prism", "sparkle"}},
			{Ref: floor, Name: "Lampadaire", Kind: lightKindLight, Dimmable: true, Brightness: 40, Color: true, White: true, Mirek: 366, Effects: []string{"candle", "fire"}},
			{Ref: ceiling, Name: "Plafonnier", Kind: lightKindLight, Dimmable: true, Brightness: 40, White: true, Mirek: 300},
			{Ref: screen, Name: "Ruban de l'écran", Kind: lightKindLight, On: true, Dimmable: true, Brightness: 60, Color: true, White: true, Mirek: 366, Effects: []string{"candle", "fire", "prism", "sparkle", "opal", "glisten", "underwater", "cosmos", "sunbeam", "enchant"}},
		},
		members: map[string][]string{
			home:   {desk, screen, ceiling, floor},
			office: {desk, screen},
			lounge: {ceiling, floor},
		},
	}
}

var demoLightScenes = []LightScene{
	{ID: demoID("21"), Name: "Concentration", Group: "Bureau"},
	{ID: demoID("22"), Name: "Jeu", Group: "Bureau"},
	{ID: demoID("23"), Name: "Détente", Group: "Salon"},
}

func (d *demoLights) Paired() bool {
	d.mu.Lock()
	defer d.mu.Unlock()
	return d.paired
}

func (d *demoLights) Host() string {
	if d.Paired() {
		return demoBridgeHost
	}
	return ""
}

func (d *demoLights) Find(context.Context) ([]string, error) { return []string{demoBridgeHost}, nil }

func (d *demoLights) Pair(_ context.Context, host string) error {
	if !validBridgeHost(host) {
		return invalid(errNotPaired)
	}
	d.mu.Lock()
	defer d.mu.Unlock()
	if !d.pressed {
		d.pressed = true
		return invalid(errLinkButton)
	}
	d.paired = true
	return nil
}

func (d *demoLights) Forget() error {
	d.mu.Lock()
	defer d.mu.Unlock()
	d.paired, d.pressed = false, false
	return nil
}

func (d *demoLights) Home(context.Context) ([]LightTarget, []LightScene, error) {
	d.mu.Lock()
	defer d.mu.Unlock()
	if !d.paired {
		return nil, nil, invalid(errNotPaired)
	}
	return slices.Clone(d.targets), slices.Clone(demoLightScenes), nil
}

func (d *demoLights) Set(_ context.Context, ref string, change LightChange) error {
	d.mu.Lock()
	defer d.mu.Unlock()
	if !d.paired {
		return invalid(errNotPaired)
	}
	changed := append([]string{ref}, d.members[ref]...)
	for i := range d.targets {
		if !slices.Contains(changed, d.targets[i].Ref) {
			continue
		}
		if change.On != nil {
			d.targets[i].On = *change.On
		}
		if change.Brightness != nil {
			d.targets[i].Brightness = *change.Brightness
		}
		if change.Brighter != 0 {
			d.targets[i].Brightness = min(maxBrightness, max(minBrightness, d.targets[i].Brightness+change.Brighter))
		}
		lamp := d.targets[i].Kind == lightKindLight
		if change.Mirek != 0 && lamp {
			d.targets[i].Mirek = change.Mirek
		}
		if change.Warmer != 0 && lamp {
			d.targets[i].Mirek = min(maxMirek, max(minMirek, d.targets[i].Mirek+change.Warmer))
		}
		if change.Effect != "" && d.targets[i].Ref == ref {
			if change.Effect != effectNone && !slices.Contains(d.targets[i].Effects, change.Effect) {
				return errors.New("le pont Hue a refusé : cette lampe ne connaît pas cet effet")
			}
			d.targets[i].Effect = ""
			if change.Effect != effectNone {
				d.targets[i].Effect, d.targets[i].On = change.Effect, true
			}
		}
	}
	d.last = change
	d.settle()
	return nil
}

// lastChange rend la dernière commande reçue : ce que la démonstration ne montre pas
// (couleur, fondu, clignotement) se vérifie là.
func (d *demoLights) lastChange() LightChange {
	d.mu.Lock()
	defer d.mu.Unlock()
	return d.last
}

// settle redonne à chaque groupe l'état de ses lampes : allumé dès qu'une l'est.
func (d *demoLights) settle() {
	lit := map[string]bool{}
	for _, target := range d.targets {
		lit[target.Ref] = target.On
	}
	for i := range d.targets {
		if !strings.HasPrefix(d.targets[i].Ref, lightRefGroup) {
			continue
		}
		d.targets[i].On = slices.ContainsFunc(d.members[d.targets[i].Ref], func(member string) bool { return lit[member] })
	}
}

func (d *demoLights) Recall(_ context.Context, scene string, how SceneRecall) error {
	d.mu.Lock()
	defer d.mu.Unlock()
	if !d.paired {
		return invalid(errNotPaired)
	}
	d.recall = how
	position := slices.IndexFunc(demoLightScenes, func(known LightScene) bool { return known.ID == scene })
	if position < 0 {
		return invalid(errNotPaired)
	}
	// Une scène allume les lampes de sa pièce.
	for i := range d.targets {
		if d.targets[i].Name != demoLightScenes[position].Group {
			continue
		}
		for j := range d.targets {
			if slices.Contains(d.members[d.targets[i].Ref], d.targets[j].Ref) {
				d.targets[j].On = true
				if how.Brightness != 0 {
					d.targets[j].Brightness = how.Brightness
				}
			}
		}
	}
	d.settle()
	return nil
}
