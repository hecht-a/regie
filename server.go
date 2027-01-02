package main

import (
	"context"
	"crypto/subtle"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"mime"
	"net"
	"net/http"
	"os"
	"slices"
	"strconv"
	"strings"
	"time"
)

const (
	tokenParam     = "k"
	tokenCookie    = "vmr"
	cookieLifetime = 365 * 24 * time.Hour
	// La plus longue demande légitime est le rangement d'une page de pavé pleine (maxMacros
	// cases) : un peu moins de 2 Kio. La borne reste petite, avec de la marge.
	maxRequestSize = 8 << 10

	// Délai de reconnexion demandé au navigateur quand le flux d'événements se coupe.
	streamRetry = "retry: 1000\n\n"
)

// Server expose l'interface web et l'API. Seule l'API est protégée : les fichiers
// statiques ne contiennent aucun secret.
type Server struct {
	hub     *Hub
	updater *Updater
	token   string
	port    string
	assets  fs.FS
	ipLinks bool         // liens de liaison par adresse IP plutôt que par nom en .local
	logPath string       // journal du serveur ; vide en mode démo
	https   *httpsAccess // connexion sécurisée ; nil : elle n'a pas pu s'ouvrir
}

// httpsAccess est ce que le serveur sait de sa connexion sécurisée.
type httpsAccess struct {
	identity *tlsIdentity
	port     string
}

const authorityPath = "/https/ca.crt"

func (s *Server) Handler() http.Handler {
	if s.updater == nil {
		s.updater = &Updater{current: version, disabled: "mises à jour non configurées"}
	}
	mux := http.NewServeMux()
	mux.Handle("GET /", s.login(http.FileServerFS(s.assets)))
	// Sans contrôle d'accès : ce certificat est public par nature, et Safari doit pouvoir le
	// télécharger hors de l'appli installée, qui seule détient le code d'accès.
	mux.HandleFunc("GET "+authorityPath, s.authorityCertificate)
	mux.HandleFunc("GET /api/https", s.protect(s.httpsState))
	mux.HandleFunc("GET /api/events", s.protect(s.events))
	mux.HandleFunc("GET /api/info", s.protect(s.info))
	mux.HandleFunc("POST /api/set", s.protect(s.set))
	mux.HandleFunc("POST /api/visibility", s.protect(s.visibility))
	mux.HandleFunc("POST /api/order", s.protect(s.order))
	mux.HandleFunc("POST /api/color", s.protect(s.color))
	mux.HandleFunc("POST /api/name", s.protect(s.name))
	mux.HandleFunc("GET /api/devices", s.protect(s.devices))
	mux.HandleFunc("POST /api/device", s.protect(s.device))
	mux.HandleFunc("GET /api/eq", s.protect(s.eq))
	mux.HandleFunc("POST /api/eq", s.protect(s.setEQ))
	mux.HandleFunc("POST /api/diagnostic", s.protect(s.diagnostic))
	mux.HandleFunc("GET /api/log", s.protect(s.log))
	mux.HandleFunc("GET /api/autostart", s.protect(s.autostartState))
	mux.HandleFunc("POST /api/autostart", s.protect(s.setAutostart))
	mux.HandleFunc("GET /api/appvolumes", s.protect(s.appVolumes))
	mux.HandleFunc("GET /api/appvolumes/icon", s.protect(s.appVolumeIcon))
	mux.HandleFunc("POST /api/appvolume", s.protect(s.appVolume))
	mux.HandleFunc("POST /api/engine/restart", s.protect(s.restartEngine))
	mux.HandleFunc("GET /api/update", s.protect(s.updateStatus))
	mux.HandleFunc("POST /api/update/check", s.protect(s.checkUpdate))
	mux.HandleFunc("POST /api/update/apply", s.protect(s.applyUpdate))
	mux.HandleFunc("POST /api/macros/save", s.protect(s.saveMacro))
	mux.HandleFunc("POST /api/macros/delete", s.protect(s.deleteMacro))
	mux.HandleFunc("POST /api/macros/trigger", s.protect(s.triggerMacro))
	mux.HandleFunc("POST /api/macros/order", s.protect(s.orderMacros))
	mux.HandleFunc("POST /api/macros/layout", s.protect(s.arrangeMacros))
	mux.HandleFunc("POST /api/macros/pages", s.protect(s.macroPages))
	mux.HandleFunc("POST /api/macros/image", s.protect(s.addMacroImage))
	mux.HandleFunc("GET /api/macros/image", s.protect(s.macroImage))
	mux.HandleFunc("GET /api/nowplaying/picture", s.protect(s.trackPicture))
	mux.HandleFunc("POST /api/media", s.protect(s.mediaKey))
	mux.HandleFunc("POST /api/media/player", s.protect(s.choosePlayer))
	mux.HandleFunc("POST /api/media/seek", s.protect(s.seekPlayer))
	mux.HandleFunc("POST /api/macros/test", s.protect(s.testMacro))
	mux.HandleFunc("POST /api/macros/learn", s.protect(s.learnMacro))
	mux.HandleFunc("GET /api/apps", s.protect(s.apps))
	mux.HandleFunc("GET /api/apps/icon", s.protect(s.appIcon))
	mux.HandleFunc("POST /api/scenes/save", s.protect(s.scene(s.hub.SaveScene)))
	mux.HandleFunc("POST /api/scenes/apply", s.protect(s.scene(s.hub.ApplyScene)))
	mux.HandleFunc("POST /api/scenes/delete", s.protect(s.scene(s.hub.DeleteScene)))
	mux.HandleFunc("POST /api/scenes/rename", s.protect(s.renameScene))
	mux.HandleFunc("POST /api/presets/apply", s.protect(s.preset(s.hub.ApplyPreset)))
	mux.HandleFunc("POST /api/presets/save", s.protect(s.preset(s.hub.SavePreset)))
	mux.HandleFunc("POST /api/presets/delete", s.protect(s.deletePreset))
	mux.HandleFunc("GET /api/lights", s.protect(s.lights))
	mux.HandleFunc("POST /api/lights/find", s.protect(s.findLights))
	mux.HandleFunc("POST /api/lights/pair", s.protect(s.pairLights))
	mux.HandleFunc("POST /api/lights/forget", s.protect(s.forgetLights))
	mux.HandleFunc("POST /api/lights/set", s.protect(s.setLight))
	mux.HandleFunc("POST /api/lights/indicator", s.protect(s.micLight))
	return mux
}

func (s *Server) validToken(candidate string) bool {
	return subtle.ConstantTimeCompare([]byte(candidate), []byte(s.token)) == 1
}

// login pose le cookie d'accès quand la page est ouverte avec le lien complet (?k=...).
// SameSite=Strict : un autre site ne peut pas piloter le mixeur à travers le navigateur.
func (s *Server) login(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if s.validToken(r.URL.Query().Get(tokenParam)) {
			// Un cookie par protocole. Le navigateur ne range les cookies ni par port ni par
			// protocole : sous un seul nom, la page en HTTP ne pourrait plus poser le sien une
			// fois que la page en HTTPS a posé un cookie « Secure », et répondrait « accès refusé ».
			secure := r.TLS != nil
			http.SetCookie(w, &http.Cookie{
				Name: accessCookie(secure), Value: s.token, Path: "/", HttpOnly: true, Secure: secure,
				SameSite: http.SameSiteStrictMode, MaxAge: int(cookieLifetime.Seconds()),
			})
			if secure {
				// La v0.43.0 posait ce cookie « Secure » sous le nom de la page en HTTP : on le retire.
				http.SetCookie(w, &http.Cookie{Name: tokenCookie, Path: "/", HttpOnly: true, Secure: true, SameSite: http.SameSiteStrictMode, MaxAge: -1})
			}
		}
		w.Header().Set("Cache-Control", "no-cache")
		next.ServeHTTP(w, r)
	})
}

// accessCookie nomme le cookie d'accès de la page en HTTP ou de la page en HTTPS.
func accessCookie(secure bool) string {
	if secure {
		return tokenCookie + "_s"
	}
	return tokenCookie
}

func (s *Server) protect(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		cookie, err := r.Cookie(accessCookie(r.TLS != nil))
		if err != nil || !s.validToken(cookie.Value) {
			http.Error(w, "accès refusé : ouvrir le lien complet affiché sur le PC", http.StatusUnauthorized)
			return
		}
		next(w, r)
	}
}

func (s *Server) events(w http.ResponseWriter, r *http.Request) {
	flusher, ok := w.(http.Flusher)
	if !ok {
		http.Error(w, "flux non supporté", http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("Cache-Control", "no-store")
	if _, err := w.Write([]byte(streamRetry)); err != nil {
		return
	}
	messages, unsubscribe := s.hub.Subscribe()
	defer unsubscribe()
	for {
		select {
		case <-r.Context().Done():
			return
		case message, open := <-messages:
			if !open {
				return
			}
			if _, err := w.Write(message); err != nil {
				return
			}
			flusher.Flush()
		}
	}
}

// decode lit le corps JSON d'une demande et répond lui-même en cas de refus.
func decode(w http.ResponseWriter, r *http.Request, into any) bool {
	// Type imposé : un formulaire d'un autre site ne peut pas l'envoyer sans pré-vérification CORS.
	if mediaType, _, _ := mime.ParseMediaType(r.Header.Get("Content-Type")); mediaType != "application/json" {
		http.Error(w, "Content-Type application/json attendu", http.StatusUnsupportedMediaType)
		return false
	}
	decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxRequestSize))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(into); err != nil {
		http.Error(w, "demande illisible", http.StatusBadRequest)
		return false
	}
	return true
}

func reply(w http.ResponseWriter, err error) {
	switch {
	case err == nil:
		w.WriteHeader(http.StatusNoContent)
	case errors.Is(err, ErrInvalidCommand):
		http.Error(w, err.Error(), http.StatusBadRequest)
	case errors.Is(err, ErrNoServer):
		http.Error(w, err.Error(), http.StatusServiceUnavailable)
	default:
		http.Error(w, err.Error(), http.StatusInternalServerError)
	}
}

func (s *Server) set(w http.ResponseWriter, r *http.Request) {
	var command Command
	if decode(w, r, &command) {
		reply(w, s.hub.Apply(r.Context(), command))
	}
}

func (s *Server) visibility(w http.ResponseWriter, r *http.Request) {
	var hidden struct {
		Strips []int `json:"strips"`
		Buses  []int `json:"buses"`
	}
	if decode(w, r, &hidden) {
		reply(w, s.hub.SetHidden(r.Context(), hidden.Strips, hidden.Buses))
	}
}

// updateStatus dit s'il existe une version plus récente. Une vérification impossible
// (pas d'accès à Internet) n'est pas une erreur de l'API : elle est décrite dans la réponse.
func (s *Server) updateStatus(w http.ResponseWriter, r *http.Request) {
	s.writeUpdateStatus(w, r, false)
}

// checkUpdate repose la question à GitHub sans attendre la fin du délai de cache.
func (s *Server) checkUpdate(w http.ResponseWriter, r *http.Request) {
	var none struct{}
	if decode(w, r, &none) {
		s.writeUpdateStatus(w, r, true)
	}
}

func (s *Server) writeUpdateStatus(w http.ResponseWriter, r *http.Request, force bool) {
	status, err := s.updater.Check(r.Context(), force)
	response := struct {
		UpdateStatus
		Error string `json:"error"`
	}{UpdateStatus: status}
	if err != nil {
		response.Error = err.Error()
	}
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	_ = json.NewEncoder(w).Encode(response)
}

func (s *Server) applyUpdate(w http.ResponseWriter, r *http.Request) {
	var none struct{}
	if !decode(w, r, &none) {
		return
	}
	installed, err := s.updater.Apply(r.Context())
	switch {
	case errors.Is(err, errUpToDate):
		http.Error(w, err.Error(), http.StatusConflict)
	case err != nil:
		http.Error(w, err.Error(), http.StatusBadGateway)
	default:
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]string{"version": installed})
	}
}

func (s *Server) restartEngine(w http.ResponseWriter, r *http.Request) {
	var none struct{}
	if decode(w, r, &none) {
		reply(w, s.hub.RestartEngine(r.Context()))
	}
}

func (s *Server) order(w http.ResponseWriter, r *http.Request) {
	var request struct {
		Target string `json:"target"`
		Order  []int  `json:"order"`
	}
	if decode(w, r, &request) {
		reply(w, s.hub.SetOrder(r.Context(), request.Target, request.Order))
	}
}

func (s *Server) color(w http.ResponseWriter, r *http.Request) {
	var request struct {
		Target string `json:"target"`
		Index  int    `json:"index"`
		Color  string `json:"color"`
	}
	if decode(w, r, &request) {
		reply(w, s.hub.SetColor(r.Context(), request.Target, request.Index, request.Color))
	}
}

func (s *Server) name(w http.ResponseWriter, r *http.Request) {
	var request struct {
		Target string `json:"target"`
		Index  int    `json:"index"`
		Label  string `json:"label"`
		Icon   string `json:"icon"`
	}
	if decode(w, r, &request) {
		reply(w, s.hub.SetName(r.Context(), request.Target, request.Index, request.Label, request.Icon))
	}
}

// devices donne les périphériques du PC qu'une voie matérielle peut prendre.
func (s *Server) devices(w http.ResponseWriter, r *http.Request) {
	index, err := strconv.Atoi(r.URL.Query().Get("index"))
	if err != nil {
		http.Error(w, "numéro de voie invalide", http.StatusBadRequest)
		return
	}
	devices, err := s.hub.Devices(r.Context(), r.URL.Query().Get("target"), index)
	if err != nil {
		reply(w, err)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	_ = json.NewEncoder(w).Encode(map[string][]Device{"devices": devices})
}

func (s *Server) device(w http.ResponseWriter, r *http.Request) {
	var request struct {
		Target string `json:"target"`
		Index  int    `json:"index"`
		Driver string `json:"driver"`
		Name   string `json:"name"`
	}
	if decode(w, r, &request) {
		reply(w, s.hub.SetDevice(r.Context(), request.Target, request.Index, request.Driver, request.Name))
	}
}

// eq donne les six bandes de l'égaliseur d'une voie, lues à la demande.
func (s *Server) eq(w http.ResponseWriter, r *http.Request) {
	index, err := strconv.Atoi(r.URL.Query().Get("index"))
	if err != nil {
		http.Error(w, "numéro de voie invalide", http.StatusBadRequest)
		return
	}
	cells, err := s.hub.EQ(r.Context(), r.URL.Query().Get("target"), index)
	if err != nil {
		reply(w, err)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	_ = json.NewEncoder(w).Encode(map[string][]EQCell{"cells": cells})
}

func (s *Server) setEQ(w http.ResponseWriter, r *http.Request) {
	var request struct {
		Target string `json:"target"`
		Index  int    `json:"index"`
		Cell   int    `json:"cell"`
		EQCell
	}
	if decode(w, r, &request) {
		reply(w, s.hub.SetEQCell(r.Context(), request.Target, request.Index, request.Cell, request.EQCell))
	}
}

// diagnostic essaie les fonctions de Régie sur ce Voicemeeter et ce PC.
func (s *Server) diagnostic(w http.ResponseWriter, r *http.Request) {
	checks, err := s.hub.Diagnose(r.Context())
	if err != nil {
		reply(w, err)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	_ = json.NewEncoder(w).Encode(map[string][]Check{"checks": checks})
}

// log donne les dernières lignes du journal du serveur.
func (s *Server) log(w http.ResponseWriter, r *http.Request) {
	text, err := logTail(s.logPath)
	if err != nil {
		http.Error(w, err.Error(), http.StatusNotFound)
		return
	}
	w.Header().Set("Content-Type", "text/plain; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	_, _ = w.Write([]byte(text))
}

// autostartState dit si Régie démarrera à la prochaine ouverture de session.
func (s *Server) autostartState(w http.ResponseWriter, _ *http.Request) {
	state, err := s.hub.autostart.State()
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	_ = json.NewEncoder(w).Encode(map[string]AutostartState{"state": state})
}

// setAutostart active ou retire le lancement à l'ouverture de session. Le programme
// inscrit est celui qui tourne : la demande ne porte qu'un oui ou un non.
func (s *Server) setAutostart(w http.ResponseWriter, r *http.Request) {
	var request struct {
		Enabled bool `json:"enabled"`
	}
	if decode(w, r, &request) {
		reply(w, s.hub.autostart.Set(request.Enabled))
	}
}

// appVolumes donne les applications du mélangeur de volume de Windows, détectées à
// chaque demande : celles qui jouent du son, ou viennent d'en jouer.
func (s *Server) appVolumes(w http.ResponseWriter, r *http.Request) {
	apps, err := s.hub.appMixer.Apps()
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	_ = json.NewEncoder(w).Encode(map[string][]AppSound{"apps": slices.Concat([]AppSound{}, apps)})
}

// appVolume règle une application de la liste : son volume et sa coupure.
func (s *Server) appVolume(w http.ResponseWriter, r *http.Request) {
	var request struct {
		ID     string  `json:"id"`
		Volume float64 `json:"volume"`
		Mute   bool    `json:"mute"`
	}
	if !decode(w, r, &request) {
		return
	}
	volume, err := appVolumeLevel(request.Volume)
	if err == nil {
		err = s.hub.appMixer.Set(request.ID, volume, request.Mute)
	}
	if err == nil {
		// Le volume choisi ici est retenu : l'application le retrouvera en revenant.
		err = s.hub.RememberAppVolume(r.Context(), request.ID, volume)
	}
	// Une application qui a quitté le mélangeur n'est pas une panne : la demande arrive trop tard.
	if errors.Is(err, ErrAppSilent) {
		err = invalid(err)
	}
	reply(w, err)
}

// appVolumeIcon sert l'icône d'une application du mélangeur, que la tablette garde une heure.
func (s *Server) appVolumeIcon(w http.ResponseWriter, r *http.Request) {
	icon, err := s.hub.appMixer.Icon(r.URL.Query().Get("id"))
	if err != nil {
		http.Error(w, err.Error(), http.StatusNotFound)
		return
	}
	w.Header().Set("Content-Type", "image/png")
	w.Header().Set("Cache-Control", "private, max-age=3600")
	_, _ = w.Write(icon)
}

func (s *Server) saveMacro(w http.ResponseWriter, r *http.Request) {
	var macro Macro
	if decode(w, r, &macro) {
		reply(w, s.hub.SaveMacro(r.Context(), macro))
	}
}

func (s *Server) deleteMacro(w http.ResponseWriter, r *http.Request) {
	var request struct {
		ID int `json:"id"`
	}
	if decode(w, r, &request) {
		reply(w, s.hub.DeleteMacro(r.Context(), request.ID))
	}
}

func (s *Server) triggerMacro(w http.ResponseWriter, r *http.Request) {
	var request struct {
		ID int  `json:"id"`
		On bool `json:"on"`
	}
	if decode(w, r, &request) {
		reply(w, s.hub.TriggerMacro(r.Context(), request.ID, request.On))
	}
}

func (s *Server) orderMacros(w http.ResponseWriter, r *http.Request) {
	var request struct {
		Order []int `json:"order"`
	}
	if decode(w, r, &request) {
		reply(w, s.hub.OrderMacros(r.Context(), request.Order))
	}
}

func (s *Server) arrangeMacros(w http.ResponseWriter, r *http.Request) {
	var request struct {
		Page  string           `json:"page"`
		Cells []MacroPlacement `json:"cells"`
	}
	if decode(w, r, &request) {
		reply(w, s.hub.ArrangeMacros(r.Context(), request.Page, request.Cells))
	}
}

// addMacroImage reçoit l'image d'un bouton, en PNG, et rend l'empreinte sous laquelle
// elle est rangée. Le type imposé écarte l'envoi par un formulaire d'un autre site.
func (s *Server) addMacroImage(w http.ResponseWriter, r *http.Request) {
	if mediaType, _, _ := mime.ParseMediaType(r.Header.Get("Content-Type")); mediaType != "image/png" {
		http.Error(w, "Content-Type image/png attendu", http.StatusUnsupportedMediaType)
		return
	}
	upload, err := io.ReadAll(http.MaxBytesReader(w, r.Body, maxImageBytes+1))
	if err != nil {
		http.Error(w, fmt.Sprintf("image trop lourde (%d Kio au plus)", maxImageBytes>>10), http.StatusBadRequest)
		return
	}
	id, err := s.hub.AddMacroImage(r.Context(), upload)
	if err != nil {
		reply(w, err)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]string{"id": id})
}

// macroImage sert l'image d'un bouton. Son adresse porte l'empreinte de son contenu :
// la tablette peut la garder indéfiniment.
func (s *Server) macroImage(w http.ResponseWriter, r *http.Request) {
	picture, known := s.hub.images.Get(r.URL.Query().Get("id"))
	if !known {
		http.Error(w, "image inconnue", http.StatusNotFound)
		return
	}
	w.Header().Set("Content-Type", "image/png")
	w.Header().Set("Cache-Control", "private, max-age=31536000, immutable")
	_, _ = w.Write(picture)
}

// mediaKey adresse au lecteur montré une commande de la liste fermée : celles de la case
// « morceau en cours » (précédent, lecture ou pause, suivant).
func (s *Server) mediaKey(w http.ResponseWriter, r *http.Request) {
	var request struct {
		Key string `json:"key"`
	}
	if !decode(w, r, &request) {
		return
	}
	reply(w, s.hub.CommandPlayer(r.Context(), request.Key))
}

// seekPlayer place le lecteur montré à un endroit du morceau, en millisecondes.
func (s *Server) seekPlayer(w http.ResponseWriter, r *http.Request) {
	var request struct {
		Position int64 `json:"position"`
	}
	if !decode(w, r, &request) {
		return
	}
	reply(w, s.hub.SeekPlayer(r.Context(), request.Position))
}

// choosePlayer fait montrer un autre lecteur par la case « morceau en cours », parmi ceux
// que le serveur a lui-même annoncés.
func (s *Server) choosePlayer(w http.ResponseWriter, r *http.Request) {
	var request struct {
		Player string `json:"player"`
	}
	if !decode(w, r, &request) {
		return
	}
	reply(w, s.hub.ChoosePlayer(r.Context(), request.Player))
}

// trackPicture sert la vignette du morceau en cours, telle que le lecteur la fournit.
func (s *Server) trackPicture(w http.ResponseWriter, r *http.Request) {
	picture, err := s.hub.TrackPicture(r.Context())
	if err != nil || len(picture) == 0 {
		http.Error(w, "pas de vignette", http.StatusNotFound)
		return
	}
	// Seules des images sont servies : un lecteur ne peut pas faire passer autre chose.
	kind := http.DetectContentType(picture)
	if !strings.HasPrefix(kind, "image/") {
		http.Error(w, "pas de vignette", http.StatusNotFound)
		return
	}
	w.Header().Set("Content-Type", kind)
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Cache-Control", "private, max-age=3600")
	_, _ = w.Write(picture)
}

func (s *Server) macroPages(w http.ResponseWriter, r *http.Request) {
	var request struct {
		Action string `json:"action"`
		Name   string `json:"name"`
		To     string `json:"to"`
	}
	if decode(w, r, &request) {
		reply(w, s.hub.EditMacroPages(r.Context(), request.Action, request.Name, request.To))
	}
}

// apps donne les applications du PC qu'un bouton peut ouvrir.
func (s *Server) apps(w http.ResponseWriter, r *http.Request) {
	apps, err := s.hub.launcher.Apps()
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	_ = json.NewEncoder(w).Encode(map[string][]App{"apps": slices.Concat([]App{}, apps)})
}

// appIcon sert l'icône d'une application, que la tablette garde une heure.
func (s *Server) appIcon(w http.ResponseWriter, r *http.Request) {
	icon, err := s.hub.launcher.Icon(r.URL.Query().Get("id"))
	if err != nil {
		http.Error(w, err.Error(), http.StatusNotFound)
		return
	}
	w.Header().Set("Content-Type", "image/png")
	w.Header().Set("Cache-Control", "private, max-age=3600")
	_, _ = w.Write(icon)
}

// learnMacro répond quand un bouton a été actionné dans MacroButtons, ou au bout du délai
// de recherche (index -1) : la demande reste donc ouverte quelques secondes.
func (s *Server) learnMacro(w http.ResponseWriter, r *http.Request) {
	var none struct{}
	if !decode(w, r, &none) {
		return
	}
	button, err := s.hub.LearnMacro(r.Context())
	if err != nil {
		reply(w, err)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]int{"index": button})
}

func (s *Server) testMacro(w http.ResponseWriter, r *http.Request) {
	var request struct {
		Index int `json:"index"`
	}
	if decode(w, r, &request) {
		reply(w, s.hub.TestMacro(r.Context(), request.Index))
	}
}

// scene adapte une action du hub portant sur une scène nommée.
func (s *Server) scene(action func(context.Context, string) error) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		var request struct {
			Name string `json:"name"`
		}
		if decode(w, r, &request) {
			reply(w, action(r.Context(), request.Name))
		}
	}
}

// renameScene donne un nouveau nom à une scène.
func (s *Server) renameScene(w http.ResponseWriter, r *http.Request) {
	var request struct {
		Name string `json:"name"`
		To   string `json:"to"`
	}
	if decode(w, r, &request) {
		reply(w, s.hub.RenameScene(r.Context(), request.Name, request.To))
	}
}

// preset adapte une action du hub portant sur un effet préfait et une voie.
func (s *Server) preset(action func(context.Context, string, int, string) error) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		var request struct {
			Target string `json:"target"`
			Index  int    `json:"index"`
			Name   string `json:"name"`
		}
		if decode(w, r, &request) {
			reply(w, action(r.Context(), request.Target, request.Index, request.Name))
		}
	}
}

func (s *Server) deletePreset(w http.ResponseWriter, r *http.Request) {
	var request struct {
		Target string `json:"target"`
		Name   string `json:"name"`
	}
	if decode(w, r, &request) {
		reply(w, s.hub.DeletePreset(r.Context(), request.Target, request.Name))
	}
}

type pairingLink struct {
	URL string   `json:"url"`
	QR  []string `json:"qr"` // lignes de modules, '1' = sombre
}

// info donne, au navigateur du PC uniquement, les liens à ouvrir sur les autres appareils.
func (s *Server) info(w http.ResponseWriter, r *http.Request) {
	links := []pairingLink{}
	if host, _, err := net.SplitHostPort(r.RemoteAddr); err == nil && net.ParseIP(host).IsLoopback() {
		for _, url := range pairingURLs(s.port, s.token, s.ipLinks) {
			link := pairingLink{URL: url}
			if matrix, _, err := encodeQR(link.URL, qrNoForcedMask); err == nil {
				link.QR = qrRows(matrix)
			}
			links = append(links, link)
		}
	}
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	_ = json.NewEncoder(w).Encode(map[string][]pairingLink{"links": links})
}

// authorityCertificate donne le certificat de l'autorité de Régie, à installer sur l'appareil.
func (s *Server) authorityCertificate(w http.ResponseWriter, _ *http.Request) {
	if s.https == nil {
		http.Error(w, "connexion sécurisée indisponible", http.StatusNotFound)
		return
	}
	w.Header().Set("Content-Type", "application/x-x509-ca-cert")
	w.Header().Set("Content-Disposition", `attachment; filename="regie-ca.crt"`)
	w.Header().Set("Cache-Control", "no-store")
	_, _ = w.Write(s.https.identity.authorityPEM)
}

type httpsState struct {
	Available   bool   `json:"available"`             // le serveur écoute en HTTPS
	Secure      bool   `json:"secure"`                // cette requête est arrivée en HTTPS
	URL         string `json:"url,omitempty"`         // la même page en HTTPS, code d'accès compris
	Certificate string `json:"certificate,omitempty"` // où télécharger le certificat de l'autorité
}

// httpsState dit à un appareil déjà relié comment passer en connexion sécurisée. Le lien
// porte le code d'accès : l'appareil le détient déjà, dans son cookie.
func (s *Server) httpsState(w http.ResponseWriter, r *http.Request) {
	state := httpsState{Secure: r.TLS != nil}
	if s.https != nil {
		state.Available = true
		state.Certificate = authorityPath
		state.URL = fmt.Sprintf("https://%s/?%s=%s", net.JoinHostPort(s.secureHost(r.Host), s.https.port), tokenParam, s.token)
	}
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	_ = json.NewEncoder(w).Encode(state)
}

// secureHost garde le nom par lequel l'appareil joint déjà le PC, si le certificat vaut pour
// lui ; sinon, le nom du PC en .local.
func (s *Server) secureHost(requested string) string {
	host := requested
	if name, _, err := net.SplitHostPort(requested); err == nil {
		host = name
	}
	if s.https.identity.covers(host) {
		return host
	}
	return s.https.identity.leaf.DNSNames[0]
}

// pairingHosts donne l'adresse à ouvrir sur les autres appareils : le nom du PC en
// .local, qui survit à un changement d'adresse IP. Les adresses IP ne servent que sur
// demande (--ip-links) ou si le nom du PC est inutilisable.
func (s *Server) pairingHosts() []string { return pairingHosts(s.ipLinks) }

// pairingURLs donne les liens à ouvrir sur les autres appareils, code d'accès compris.
func pairingURLs(port, token string, ipLinks bool) []string {
	var urls []string
	for _, host := range pairingHosts(ipLinks) {
		urls = append(urls, fmt.Sprintf("http://%s/?%s=%s", net.JoinHostPort(host, port), tokenParam, token))
	}
	return urls
}

func pairingHosts(ipLinks bool) []string {
	if !ipLinks {
		if name, err := os.Hostname(); err == nil {
			if host, ok := localName(name); ok {
				return []string{host}
			}
		}
	}
	return localAddresses()
}

// localName transforme un nom de machine en nom mDNS (« MonPC » -> « monpc.local »).
func localName(hostname string) (string, bool) {
	const maxLabelLength = 63
	name, _, _ := strings.Cut(strings.ToLower(hostname), ".")
	if name == "" || len(name) > maxLabelLength {
		return "", false
	}
	for _, character := range name {
		isLetterOrDigit := character >= 'a' && character <= 'z' || character >= '0' && character <= '9'
		if !isLetterOrDigit && character != '-' {
			return "", false
		}
	}
	return name + ".local", true
}

// localAddresses liste les adresses IPv4 privées de la machine (Wi-Fi, Ethernet).
func localAddresses() []string {
	addresses := []string{}
	found, err := net.InterfaceAddrs()
	if err != nil {
		return addresses
	}
	for _, address := range found {
		network, ok := address.(*net.IPNet)
		if !ok {
			continue
		}
		if ip := network.IP.To4(); ip != nil && ip.IsPrivate() {
			addresses = append(addresses, ip.String())
		}
	}
	return addresses
}
