package main

import (
	"bytes"
	"cmp"
	"context"
	"crypto/sha256"
	"crypto/tls"
	"crypto/x509"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"os"
	"slices"
	"strings"
	"sync"
	"time"
)

// Pont Philips Hue, par son API locale (CLIP v2, en HTTPS). Régie s'y relie comme toute
// application Hue : on presse le bouton du pont, qui remet alors une clé d'application.
//
// Le certificat du pont vient d'une autorité privée de Signify et porte l'identifiant du
// pont, pas son adresse : une vérification ordinaire ne passe pas. Régie retient donc, au
// moment où le bouton est pressé, l'empreinte de la clé publique du pont, et n'accepte
// ensuite que lui (comme SSH retient une machine à la première connexion).

const (
	hueDeviceType   = "regie#pc" // nom sous lequel Régie apparaît dans l'application Hue
	hueKeyHeader    = "hue-application-key"
	hueDiscoveryURL = "https://discovery.meethue.com/"
	hueLinkFile     = "hue.secret"

	hueTimeout        = 5 * time.Second
	hueStructureLife  = time.Minute      // pièces, zones et scènes changent rarement : relues une fois par minute
	hueDiscoveryLife  = 15 * time.Minute // le service de recherche de Philips refuse les demandes rapprochées
	hueLightGap       = 100 * time.Millisecond
	hueGroupGap       = time.Second // le pont demande de ne pas commander un groupe plus d'une fois par seconde
	hueLinkButtonCode = 101
	hueResponseMax    = 4 << 20
)

var (
	errLinkButton    = errors.New("appuie sur le bouton du pont Hue, puis réessaie dans les 30 secondes")
	errBridgeChanged = errors.New("le pont Hue ne présente plus le même certificat : relie-le à nouveau")
	errBridgeKey     = errors.New("le pont Hue ne reconnaît plus Régie : relie-le à nouveau")
	errBridgeBusy    = errors.New("le pont Hue est occupé : réessaie dans un instant")
	errNotPaired     = errors.New("aucun pont Hue n'est relié")
)

// hueLink est ce que Régie retient du pont. La clé est un secret : elle reste dans un
// fichier du PC, lisible par son seul utilisateur, et ne part jamais vers la tablette.
type hueLink struct {
	Host string `json:"host"`
	Key  string `json:"key"`
	Pin  string `json:"pin"` // empreinte de la clé publique du pont, relevée à l'appairage
}

type hueBridge struct {
	path string // fichier du lien ; vide : rien n'est retenu

	mu          sync.Mutex
	link        hueLink
	client      *http.Client
	structure   hueStructure
	structureAt time.Time
	found       []string
	foundAt     time.Time
	lastLight   time.Time
	lastGroup   time.Time
	lamps       map[string]hueLamp // ce que chaque lampe sait faire, relevé à la dernière lecture

	address   func(host string) string // adresse de l'API du pont ; remplacée dans les tests
	discovery string
	lightGap  time.Duration
	groupGap  time.Duration
}

// hueLamp est ce qu'il faut savoir d'une lampe pour bien la commander.
type hueLamp struct {
	mirekMin, mirekMax int  // blancs qu'elle sait produire ; 0 : inconnus
	effectsV2          bool // ses effets se commandent par « effects_v2 », et non par « effects »
}

// hueStructure est ce qui ne change que quand on réorganise sa maison dans l'application Hue.
type hueStructure struct {
	rooms, zones, scenes []hueResource
}

// newHueBridge relit le lien retenu, s'il y en a un.
func newHueBridge(directory string) *hueBridge {
	bridge := &hueBridge{
		address:   func(host string) string { return "https://" + host },
		discovery: hueDiscoveryURL,
		lightGap:  hueLightGap,
		groupGap:  hueGroupGap,
	}
	if directory == "" {
		return bridge
	}
	bridge.path = directory + string(os.PathSeparator) + hueLinkFile
	content, err := os.ReadFile(bridge.path)
	if err != nil {
		return bridge
	}
	var link hueLink
	if json.Unmarshal(content, &link) == nil && validBridgeHost(link.Host) && link.Key != "" && link.Pin != "" {
		bridge.link = link
		bridge.client = pinnedClient(link.Pin, nil)
	}
	return bridge
}

// validBridgeHost n'accepte qu'une adresse IPv4 d'un réseau privé : le serveur ne doit pas
// pouvoir être envoyé interroger une machine d'Internet.
func validBridgeHost(host string) bool {
	ip := net.ParseIP(host)
	return ip != nil && ip.To4() != nil && (ip.IsPrivate() || ip.IsLinkLocalUnicast())
}

func pinOf(certificate *x509.Certificate) string {
	sum := sha256.Sum256(certificate.RawSubjectPublicKeyInfo)
	return hex.EncodeToString(sum[:])
}

// pinnedClient n'accepte que le pont dont la clé publique a cette empreinte. Sans empreinte
// attendue (appairage), il relève celle du pont dans `seen`.
func pinnedClient(pin string, seen *string) *http.Client {
	verify := func(state tls.ConnectionState) error {
		if len(state.PeerCertificates) == 0 {
			return errBridgeChanged
		}
		got := pinOf(state.PeerCertificates[0])
		if pin == "" {
			*seen = got
			return nil
		}
		if got != pin {
			return errBridgeChanged
		}
		return nil
	}
	return &http.Client{
		Timeout: hueTimeout,
		Transport: &http.Transport{
			// La vérification ordinaire est remplacée, pas supprimée : VerifyConnection compare la
			// clé publique du pont à celle relevée quand son bouton a été pressé.
			TLSClientConfig:     &tls.Config{InsecureSkipVerify: true, VerifyConnection: verify, MinVersion: tls.VersionTLS12}, //nolint:gosec
			MaxIdleConnsPerHost: 2,
			IdleConnTimeout:     time.Minute,
		},
		// Une redirection changerait la demande en lecture et masquerait la vraie réponse.
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	}
}

func (b *hueBridge) Paired() bool {
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.link.Key != ""
}

func (b *hueBridge) Host() string {
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.link.Host
}

// Find demande au service de recherche de Philips les ponts du réseau : il les connaît par
// l'adresse publique de la box. Seules des adresses de réseau privé sont retenues.
func (b *hueBridge) Find(ctx context.Context) ([]string, error) {
	b.mu.Lock()
	if !b.foundAt.IsZero() && time.Since(b.foundAt) < hueDiscoveryLife {
		found := slices.Clone(b.found)
		b.mu.Unlock()
		return found, nil
	}
	b.mu.Unlock()

	request, err := http.NewRequestWithContext(ctx, http.MethodGet, b.discovery, nil)
	if err != nil {
		return nil, err
	}
	response, err := (&http.Client{Timeout: hueTimeout}).Do(request)
	if err != nil {
		return nil, fmt.Errorf("recherche du pont impossible : %w", err)
	}
	defer response.Body.Close()
	if response.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("recherche du pont refusée pour l'instant (code %d) : saisis son adresse à la main", response.StatusCode)
	}
	var bridges []struct {
		Address string `json:"internalipaddress"`
	}
	if err := json.NewDecoder(io.LimitReader(response.Body, hueResponseMax)).Decode(&bridges); err != nil {
		return nil, fmt.Errorf("réponse de la recherche illisible : %w", err)
	}
	found := []string{}
	for _, bridge := range bridges {
		if validBridgeHost(bridge.Address) && !slices.Contains(found, bridge.Address) {
			found = append(found, bridge.Address)
		}
	}
	b.mu.Lock()
	b.found, b.foundAt = found, time.Now()
	b.mu.Unlock()
	return slices.Clone(found), nil
}

// Pair demande une clé d'application au pont : il n'en donne que dans les secondes qui
// suivent un appui sur son bouton.
func (b *hueBridge) Pair(ctx context.Context, host string) error {
	if !validBridgeHost(host) {
		return invalid(fmt.Errorf("adresse de pont invalide : %q (une adresse du réseau local, comme 192.168.1.20)", host))
	}
	body, err := json.Marshal(map[string]string{"devicetype": hueDeviceType})
	if err != nil {
		return err
	}
	request, err := http.NewRequestWithContext(ctx, http.MethodPost, b.address(host)+"/api", bytes.NewReader(body))
	if err != nil {
		return err
	}
	request.Header.Set("Content-Type", "application/json")
	var pin string
	response, err := pinnedClient("", &pin).Do(request)
	if err != nil {
		return fmt.Errorf("pont Hue injoignable à cette adresse : %w", err)
	}
	defer response.Body.Close()
	var answers []struct {
		Success struct {
			Username string `json:"username"`
		} `json:"success"`
		Error struct {
			Type        int    `json:"type"`
			Description string `json:"description"`
		} `json:"error"`
	}
	if err := json.NewDecoder(io.LimitReader(response.Body, hueResponseMax)).Decode(&answers); err != nil || len(answers) == 0 {
		return fmt.Errorf("réponse inattendue à cette adresse (code %d) : est-ce bien le pont Hue ?", response.StatusCode)
	}
	answer := answers[0]
	if answer.Error.Type == hueLinkButtonCode {
		return invalid(errLinkButton)
	}
	if answer.Success.Username == "" || pin == "" {
		return fmt.Errorf("le pont Hue a refusé : %s", cmp.Or(answer.Error.Description, "raison inconnue"))
	}
	link := hueLink{Host: host, Key: answer.Success.Username, Pin: pin}
	if b.path != "" {
		content, err := json.Marshal(link)
		if err != nil {
			return err
		}
		if err := os.WriteFile(b.path, content, 0o600); err != nil {
			return err
		}
	}
	b.mu.Lock()
	b.link, b.client = link, pinnedClient(pin, nil)
	b.structureAt = time.Time{}
	b.mu.Unlock()
	return nil
}

// Forget oublie le pont. La clé reste inscrite dans le pont, où elle ne sert plus à rien :
// l'application Hue permet de l'en retirer.
func (b *hueBridge) Forget() error {
	b.mu.Lock()
	defer b.mu.Unlock()
	b.link, b.client, b.structureAt = hueLink{}, nil, time.Time{}
	if b.path == "" {
		return nil
	}
	if err := os.Remove(b.path); err != nil && !errors.Is(err, os.ErrNotExist) {
		return err
	}
	return nil
}

type hueReference struct {
	ID   string `json:"rid"`
	Type string `json:"rtype"`
}

// hueResource réunit les champs utiles des ressources lues : lampe, groupe, pièce, zone, scène.
type hueResource struct {
	ID       string `json:"id"`
	Metadata struct {
		Name string `json:"name"`
	} `json:"metadata"`
	On *struct {
		On bool `json:"on"`
	} `json:"on"`
	Dimming *struct {
		Brightness float64 `json:"brightness"`
	} `json:"dimming"`
	Color            json.RawMessage `json:"color"`
	ColorTemperature *struct {
		Mirek  *int `json:"mirek"`
		Schema struct {
			Min int `json:"mirek_minimum"`
			Max int `json:"mirek_maximum"`
		} `json:"mirek_schema"`
	} `json:"color_temperature"`
	Effects *struct {
		Status string   `json:"status"`
		Values []string `json:"effect_values"`
	} `json:"effects"`
	EffectsV2 *struct {
		Action struct {
			Values []string `json:"effect_values"`
		} `json:"action"`
		Status struct {
			Effect string `json:"effect"`
		} `json:"status"`
	} `json:"effects_v2"`
	Owner    hueReference   `json:"owner"`
	Services []hueReference `json:"services"`
	Group    hueReference   `json:"group"`
}

type hueEnvelope struct {
	Errors []struct {
		Description string `json:"description"`
	} `json:"errors"`
	Data []hueResource `json:"data"`
}

// call envoie une demande au pont relié et rend ce qu'il a répondu.
func (b *hueBridge) call(ctx context.Context, method, resource string, body any) ([]hueResource, error) {
	b.mu.Lock()
	link, client := b.link, b.client
	b.mu.Unlock()
	if link.Key == "" || client == nil {
		return nil, invalid(errNotPaired)
	}
	var payload io.Reader
	if body != nil {
		encoded, err := json.Marshal(body)
		if err != nil {
			return nil, err
		}
		payload = bytes.NewReader(encoded)
	}
	request, err := http.NewRequestWithContext(ctx, method, b.address(link.Host)+"/clip/v2/resource/"+resource, payload)
	if err != nil {
		return nil, err
	}
	request.Header.Set(hueKeyHeader, link.Key)
	if body != nil {
		request.Header.Set("Content-Type", "application/json")
	}
	response, err := client.Do(request)
	if err != nil {
		if errors.Is(err, errBridgeChanged) {
			return nil, errBridgeChanged
		}
		return nil, fmt.Errorf("pont Hue injoignable : %w", err)
	}
	defer response.Body.Close()
	switch response.StatusCode {
	case http.StatusUnauthorized, http.StatusForbidden:
		return nil, errBridgeKey
	case http.StatusTooManyRequests, http.StatusServiceUnavailable:
		return nil, errBridgeBusy
	}
	var envelope hueEnvelope
	if err := json.NewDecoder(io.LimitReader(response.Body, hueResponseMax)).Decode(&envelope); err != nil {
		return nil, fmt.Errorf("réponse du pont Hue illisible (code %d)", response.StatusCode)
	}
	if len(envelope.Errors) > 0 {
		return nil, fmt.Errorf("le pont Hue a refusé : %s", envelope.Errors[0].Description)
	}
	if response.StatusCode >= http.StatusBadRequest {
		return nil, fmt.Errorf("le pont Hue a refusé (code %d)", response.StatusCode)
	}
	return envelope.Data, nil
}

// Home lit les lumières et leur état. Pièces, zones et scènes ne sont relues qu'une fois par minute.
func (b *hueBridge) Home(ctx context.Context) ([]LightTarget, []LightScene, error) {
	lights, err := b.call(ctx, http.MethodGet, "light", nil)
	if err != nil {
		return nil, nil, err
	}
	groups, err := b.call(ctx, http.MethodGet, "grouped_light", nil)
	if err != nil {
		return nil, nil, err
	}
	structure, err := b.readStructure(ctx)
	if err != nil {
		return nil, nil, err
	}
	lamps := map[string]hueLamp{}
	for _, light := range lights {
		lamp := hueLamp{}
		if light.ColorTemperature != nil {
			lamp.mirekMin, lamp.mirekMax = light.ColorTemperature.Schema.Min, light.ColorTemperature.Schema.Max
		}
		lamp.effectsV2 = light.EffectsV2 != nil && len(light.EffectsV2.Action.Values) > 0
		lamps[lightRefLight+light.ID] = lamp
	}
	b.mu.Lock()
	b.lamps = lamps
	b.mu.Unlock()
	targets, scenes := buildHome(lights, groups, structure)
	return targets, scenes, nil
}

func (b *hueBridge) readStructure(ctx context.Context) (hueStructure, error) {
	b.mu.Lock()
	structure, fresh := b.structure, !b.structureAt.IsZero() && time.Since(b.structureAt) < hueStructureLife
	b.mu.Unlock()
	if fresh {
		return structure, nil
	}
	var err error
	if structure.rooms, err = b.call(ctx, http.MethodGet, "room", nil); err != nil {
		return structure, err
	}
	if structure.zones, err = b.call(ctx, http.MethodGet, "zone", nil); err != nil {
		return structure, err
	}
	if structure.scenes, err = b.call(ctx, http.MethodGet, "scene", nil); err != nil {
		return structure, err
	}
	b.mu.Lock()
	b.structure, b.structureAt = structure, time.Now()
	b.mu.Unlock()
	return structure, nil
}

// buildHome met en forme ce que le pont décrit : la maison entière, les pièces, les zones,
// puis les lampes, et les scènes avec le nom de leur pièce.
func buildHome(lights, groups []hueResource, structure hueStructure) ([]LightTarget, []LightScene) {
	state := map[string]hueResource{}
	for _, group := range groups {
		state[group.ID] = group
	}
	targets := []LightTarget{}
	for _, group := range groups {
		if group.Owner.Type == "bridge_home" {
			targets = append(targets, targetOf(lightRefGroup+group.ID, "Toute la maison", lightKindHome, group, true))
		}
	}
	places := map[string]string{}
	grouped := func(owners []hueResource, kind string) {
		found := []LightTarget{}
		for _, owner := range owners {
			places[owner.ID] = owner.Metadata.Name
			for _, service := range owner.Services {
				if group, known := state[service.ID]; known && service.Type == "grouped_light" {
					found = append(found, targetOf(lightRefGroup+group.ID, owner.Metadata.Name, kind, group, true))
				}
			}
		}
		sortTargets(found)
		targets = append(targets, found...)
	}
	grouped(structure.rooms, lightKindRoom)
	grouped(structure.zones, lightKindZone)
	lamps := []LightTarget{}
	for _, light := range lights {
		lamps = append(lamps, targetOf(lightRefLight+light.ID, light.Metadata.Name, lightKindLight, light, len(light.Color) > 0))
	}
	sortTargets(lamps)
	targets = append(targets, lamps...)

	scenes := []LightScene{}
	for _, scene := range structure.scenes {
		scenes = append(scenes, LightScene{ID: scene.ID, Name: scene.Metadata.Name, Group: places[scene.Group.ID]})
	}
	slices.SortFunc(scenes, func(a, b LightScene) int {
		return cmp.Or(strings.Compare(strings.ToLower(a.Group), strings.ToLower(b.Group)), strings.Compare(strings.ToLower(a.Name), strings.ToLower(b.Name)), strings.Compare(a.ID, b.ID))
	})
	return targets, scenes
}

func targetOf(ref, name, kind string, resource hueResource, color bool) LightTarget {
	target := LightTarget{Ref: ref, Name: name, Kind: kind, Color: color}
	if resource.On != nil {
		target.On = resource.On.On
	}
	if resource.Dimming != nil {
		target.Dimmable = true
		target.Brightness = int(resource.Dimming.Brightness + 0.5)
	}
	// Un groupe ne dit pas ce que savent ses lampes : on le laisse tout tenter, le pont
	// n'applique un blanc ou une couleur qu'aux lampes qui en sont capables.
	target.White = resource.ColorTemperature != nil || kind != lightKindLight
	if resource.ColorTemperature != nil && resource.ColorTemperature.Mirek != nil {
		target.Mirek = *resource.ColorTemperature.Mirek
	}
	if kind != lightKindLight {
		return target
	}
	known := []string{}
	if resource.Effects != nil {
		known = append(known, resource.Effects.Values...)
		target.Effect = resource.Effects.Status
	}
	if resource.EffectsV2 != nil {
		known = append(known, resource.EffectsV2.Action.Values...)
		target.Effect = cmp.Or(resource.EffectsV2.Status.Effect, target.Effect)
	}
	// Dans l'ordre de Régie, et sans « aucun effet », qui n'est pas un choix mais l'arrêt.
	for _, effect := range lightEffects {
		if slices.Contains(known, effect) {
			target.Effects = append(target.Effects, effect)
		}
	}
	if target.Effect == effectNone {
		target.Effect = ""
	}
	return target
}

func sortTargets(targets []LightTarget) {
	slices.SortFunc(targets, func(a, b LightTarget) int {
		return cmp.Or(strings.Compare(strings.ToLower(a.Name), strings.ToLower(b.Name)), strings.Compare(a.Ref, b.Ref))
	})
}

// pace espace les commandes comme le pont le demande : une lampe supporte une dizaine de
// commandes par seconde, un groupe une seule.
func (b *hueBridge) pace(ctx context.Context, group bool) error {
	b.mu.Lock()
	last, gap := &b.lastLight, b.lightGap
	if group {
		last, gap = &b.lastGroup, b.groupGap
	}
	now := time.Now()
	slot := last.Add(gap)
	if slot.Before(now) {
		slot = now
	}
	*last = slot
	b.mu.Unlock()
	if wait := slot.Sub(now); wait > 0 {
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(wait):
		}
	}
	return nil
}

// Set allume, éteint, règle ou colore une lampe ou un groupe.
func (b *hueBridge) Set(ctx context.Context, ref string, change LightChange) error {
	body := map[string]any{}
	if change.On != nil {
		body["on"] = map[string]bool{"on": *change.On}
	}
	if change.Brightness != nil {
		body["dimming"] = map[string]int{"brightness": *change.Brightness}
	}
	if change.Color != "" {
		x, y, err := xyFromHex(change.Color)
		if err != nil {
			return invalid(err)
		}
		body["color"] = map[string]any{"xy": map[string]float64{"x": x, "y": y}}
	}
	b.mu.Lock()
	lamp := b.lamps[ref]
	b.mu.Unlock()
	if change.Mirek != 0 {
		mirek := change.Mirek
		// Une lampe refuse un blanc qu'elle ne sait pas produire : on vise le plus proche.
		if lamp.mirekMin > 0 && lamp.mirekMax >= lamp.mirekMin {
			mirek = min(lamp.mirekMax, max(lamp.mirekMin, mirek))
		}
		body["color_temperature"] = map[string]int{"mirek": mirek}
	}
	if change.Fade > 0 {
		body["dynamics"] = map[string]int64{"duration": change.Fade.Milliseconds()}
	}
	if change.Brighter != 0 {
		body["dimming_delta"] = map[string]any{"action": hueDelta(change.Brighter), "brightness_delta": max(change.Brighter, -change.Brighter)}
	}
	if change.Warmer != 0 {
		// Plus de mireks, c'est un blanc plus chaud.
		body["color_temperature_delta"] = map[string]any{"action": hueDelta(change.Warmer), "mirek_delta": max(change.Warmer, -change.Warmer)}
	}
	if change.Effect != "" {
		// Une lampe récente annonce ses effets sous « effects_v2 » et se commande par là ; les
		// autres, par « effects ».
		if lamp.effectsV2 {
			body["effects_v2"] = map[string]any{"action": map[string]string{"effect": change.Effect}}
		} else {
			body["effects"] = map[string]string{"effect": change.Effect}
		}
	}
	if flash := change.Flash; flash != nil {
		if flash.Seconds == 0 {
			body["alert"] = map[string]string{"action": "breathe"}
		} else {
			signal := map[string]any{"signal": [...]string{"on_off", "on_off_color", "alternating"}[len(flash.Colors)], "duration": flash.Seconds * 1000}
			colors := []map[string]any{}
			for _, color := range flash.Colors {
				x, y, err := xyFromHex(color)
				if err != nil {
					return invalid(err)
				}
				colors = append(colors, map[string]any{"xy": map[string]float64{"x": x, "y": y}})
			}
			if len(colors) > 0 {
				signal["color"] = colors
			}
			body["signaling"] = signal
		}
	}
	if err := b.pace(ctx, strings.HasPrefix(ref, lightRefGroup)); err != nil {
		return err
	}
	_, err := b.call(ctx, http.MethodPut, ref, body)
	return err
}

// hueDelta dit au pont dans quel sens va un cran.
func hueDelta(step int) string {
	if step < 0 {
		return "down"
	}
	return "up"
}

// Recall rappelle une scène Hue.
func (b *hueBridge) Recall(ctx context.Context, scene string, how SceneRecall) error {
	recall := map[string]any{"action": "active"}
	if how.Lively {
		recall["action"] = "dynamic_palette"
	}
	if how.Brightness != 0 {
		recall["dimming"] = map[string]int{"brightness": how.Brightness}
	}
	if how.Fade > 0 {
		recall["duration"] = how.Fade.Milliseconds()
	}
	if err := b.pace(ctx, true); err != nil {
		return err
	}
	_, err := b.call(ctx, http.MethodPut, "scene/"+scene, map[string]any{"recall": recall})
	return err
}
