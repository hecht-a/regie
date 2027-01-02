package main

import (
	"context"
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
}

const demoBridgeHost = "192.168.1.50"

func demoID(number string) string { return "00000000-0000-4000-8000-0000000000" + number }

func newDemoLights() *demoLights {
	desk, screen, ceiling, floor := lightRefLight+demoID("11"), lightRefLight+demoID("12"), lightRefLight+demoID("13"), lightRefLight+demoID("14")
	home, office, lounge := lightRefGroup+demoID("01"), lightRefGroup+demoID("02"), lightRefGroup+demoID("03")
	return &demoLights{
		targets: []LightTarget{
			{Ref: home, Name: "Toute la maison", Kind: lightKindHome, On: true, Dimmable: true, Brightness: 60, Color: true},
			{Ref: office, Name: "Bureau", Kind: lightKindRoom, On: true, Dimmable: true, Brightness: 70, Color: true},
			{Ref: lounge, Name: "Salon", Kind: lightKindRoom, Dimmable: true, Brightness: 40, Color: true},
			{Ref: desk, Name: "Lampe du bureau", Kind: lightKindLight, On: true, Dimmable: true, Brightness: 80, Color: true},
			{Ref: floor, Name: "Lampadaire", Kind: lightKindLight, Dimmable: true, Brightness: 40, Color: true},
			{Ref: ceiling, Name: "Plafonnier", Kind: lightKindLight, Dimmable: true, Brightness: 40},
			{Ref: screen, Name: "Ruban de l'écran", Kind: lightKindLight, On: true, Dimmable: true, Brightness: 60, Color: true},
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
	}
	d.settle()
	return nil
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

func (d *demoLights) Recall(_ context.Context, scene string) error {
	d.mu.Lock()
	defer d.mu.Unlock()
	if !d.paired {
		return invalid(errNotPaired)
	}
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
			}
		}
	}
	d.settle()
	return nil
}
