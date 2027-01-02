package main

import (
	"crypto/tls"
	"crypto/x509"
	"encoding/json"
	"encoding/pem"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"testing/fstest"
	"time"
)

func testHosts() tlsHosts {
	return tlsHosts{names: []string{"poste.local", "localhost"}, addresses: []net.IP{net.IPv4(127, 0, 0, 1), net.IPv4(192, 168, 1, 20)}}
}

func authorityPool(t *testing.T, identity *tlsIdentity) (*x509.CertPool, *x509.Certificate) {
	t.Helper()
	block, _ := pem.Decode(identity.authorityPEM)
	if block == nil {
		t.Fatal("certificat de l'autorité illisible")
	}
	authority, err := x509.ParseCertificate(block.Bytes)
	if err != nil {
		t.Fatal(err)
	}
	pool := x509.NewCertPool()
	pool.AddCert(authority)
	return pool, authority
}

func TestTLSIdentityIsTrustedThroughItsAuthority(t *testing.T) {
	now := time.Now()
	identity, err := loadTLSIdentity(t.TempDir(), testHosts(), now)
	if err != nil {
		t.Fatal(err)
	}
	pool, authority := authorityPool(t, identity)
	if !authority.IsCA || !authority.PermittedDNSDomainsCritical {
		t.Error("l'autorité doit être une autorité, aux contraintes de noms critiques")
	}
	for _, host := range []string{"poste.local", "localhost", "127.0.0.1", "192.168.1.20"} {
		if !identity.covers(host) {
			t.Errorf("le certificat du serveur devrait valoir pour %s", host)
		}
	}
	if _, err := identity.leaf.Verify(x509.VerifyOptions{Roots: pool, DNSName: "poste.local", CurrentTime: now}); err != nil {
		t.Errorf("le certificat du serveur devrait être accepté : %v", err)
	}
	if validity := identity.leaf.NotAfter.Sub(identity.leaf.NotBefore); validity > 825*24*time.Hour {
		t.Errorf("validité de %v : iOS refuse au-delà de 825 jours", validity)
	}
	if len(identity.leaf.ExtKeyUsage) != 1 || identity.leaf.ExtKeyUsage[0] != x509.ExtKeyUsageServerAuth {
		t.Error("le certificat du serveur doit être limité à l'authentification de serveur")
	}
}

// L'autorité ne doit rien valoir hors du réseau local : c'est ce qui rend sa clé sans
// intérêt pour qui voudrait se faire passer pour un site d'Internet.
func TestAuthorityCannotVouchForOtherNames(t *testing.T) {
	now := time.Now()
	directory := t.TempDir()
	if _, err := loadTLSIdentity(directory, testHosts(), now); err != nil {
		t.Fatal(err)
	}
	authority, key, err := readPair(directory, authorityCertFile, authorityKeyFile)
	if err != nil {
		t.Fatal(err)
	}
	roots := x509.NewCertPool()
	roots.AddCert(authority)
	for _, foreign := range []tlsHosts{
		{names: []string{"exemple.org"}},
		{names: []string{"autre.local"}},
		{names: []string{"poste.local"}, addresses: []net.IP{net.IPv4(8, 8, 8, 8)}},
	} {
		forged, _, err := createServerCertificate(authority, key, foreign, now)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := forged.Verify(x509.VerifyOptions{Roots: roots, CurrentTime: now}); err == nil {
			t.Errorf("un certificat pour %v %v ne devrait pas être accepté", foreign.names, foreign.addresses)
		}
	}
}

func TestTLSIdentityIsKeptBetweenStarts(t *testing.T) {
	now := time.Now()
	directory := t.TempDir()
	first, err := loadTLSIdentity(directory, testHosts(), now)
	if err != nil {
		t.Fatal(err)
	}
	second, err := loadTLSIdentity(directory, testHosts(), now.Add(24*time.Hour))
	if err != nil {
		t.Fatal(err)
	}
	if string(first.authorityPEM) != string(second.authorityPEM) || !first.leaf.Equal(second.leaf) {
		t.Error("l'autorité et le certificat du serveur devraient être repris tels quels")
	}
	info, err := os.Stat(filepath.Join(directory, authorityKeyFile))
	if err != nil {
		t.Fatal(err)
	}
	if info.Mode().Perm()&0o077 != 0 {
		t.Errorf("la clé de l'autorité est lisible par d'autres : %v", info.Mode().Perm())
	}
}

func TestServerCertificateFollowsTheAddressWithoutANewAuthority(t *testing.T) {
	now := time.Now()
	directory := t.TempDir()
	first, err := loadTLSIdentity(directory, testHosts(), now)
	if err != nil {
		t.Fatal(err)
	}
	moved := testHosts()
	moved.addresses = append(moved.addresses, net.IPv4(192, 168, 1, 77))
	second, err := loadTLSIdentity(directory, moved, now)
	if err != nil {
		t.Fatal(err)
	}
	if string(first.authorityPEM) != string(second.authorityPEM) {
		t.Error("un changement d'adresse ne doit pas refaire l'autorité : les appareils devraient la réinstaller")
	}
	if !second.covers("192.168.1.77") {
		t.Error("le certificat du serveur devrait valoir pour la nouvelle adresse")
	}
	// Proche de sa fin, le certificat du serveur est refait, toujours sous la même autorité.
	later, err := loadTLSIdentity(directory, moved, now.Add(serverValidity-serverRenewBefore+time.Hour))
	if err != nil {
		t.Fatal(err)
	}
	if later.leaf.Equal(second.leaf) || string(later.authorityPEM) != string(second.authorityPEM) {
		t.Error("le certificat du serveur devrait être renouvelé, sans toucher à l'autorité")
	}
}

func TestRenamedComputerGetsANewAuthority(t *testing.T) {
	now := time.Now()
	directory := t.TempDir()
	first, err := loadTLSIdentity(directory, testHosts(), now)
	if err != nil {
		t.Fatal(err)
	}
	renamed := testHosts()
	renamed.names[0] = "nouveau.local"
	second, err := loadTLSIdentity(directory, renamed, now)
	if err != nil {
		t.Fatal(err)
	}
	if string(first.authorityPEM) == string(second.authorityPEM) || !second.covers("nouveau.local") {
		t.Error("un PC renommé doit recevoir une autorité qui vaut pour son nouveau nom")
	}
}

func TestDamagedFilesAreReplaced(t *testing.T) {
	now := time.Now()
	directory := t.TempDir()
	if _, err := loadTLSIdentity(directory, testHosts(), now); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(directory, serverCertFile), []byte("abîmé"), 0o644); err != nil {
		t.Fatal(err)
	}
	identity, err := loadTLSIdentity(directory, testHosts(), now)
	if err != nil {
		t.Fatal(err)
	}
	if !identity.covers("poste.local") {
		t.Error("un fichier abîmé devrait être refait")
	}
}

func TestHTTPSServesTheInterface(t *testing.T) {
	identity, err := loadTLSIdentity(t.TempDir(), testHosts(), time.Now())
	if err != nil {
		t.Fatal(err)
	}
	listener, err := newTLSListener("127.0.0.1:0", identity)
	if err != nil {
		t.Fatal(err)
	}
	server := &http.Server{Handler: http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.TLS == nil {
			t.Error("la requête devrait arriver chiffrée")
		}
		_, _ = io.WriteString(w, "régie")
	}), ReadHeaderTimeout: time.Second}
	go func() { _ = server.Serve(listener) }()
	defer server.Close()

	pool, _ := authorityPool(t, identity)
	client := &http.Client{Transport: &http.Transport{TLSClientConfig: &tls.Config{RootCAs: pool, ServerName: "poste.local", MinVersion: tls.VersionTLS12}}, Timeout: 5 * time.Second}
	response, err := client.Get("https://" + listener.Addr().String() + "/")
	if err != nil {
		t.Fatalf("un appareil qui se fie à l'autorité devrait joindre le serveur : %v", err)
	}
	defer response.Body.Close()
	if body, _ := io.ReadAll(response.Body); string(body) != "régie" {
		t.Errorf("réponse inattendue : %q", body)
	}
	// Sans l'autorité, la connexion est refusée : c'est ce que voit un appareil non préparé.
	stranger := &http.Client{Transport: &http.Transport{TLSClientConfig: &tls.Config{RootCAs: x509.NewCertPool(), ServerName: "poste.local", MinVersion: tls.VersionTLS12}}, Timeout: 5 * time.Second}
	if response, err := stranger.Get("https://" + listener.Addr().String() + "/"); err == nil {
		response.Body.Close()
		t.Error("sans l'autorité, la connexion devrait être refusée")
	}
}

func TestHTTPSStateGivesTheSecureLink(t *testing.T) {
	identity, err := loadTLSIdentity(t.TempDir(), testHosts(), time.Now())
	if err != nil {
		t.Fatal(err)
	}
	server := &Server{token: "jeton-de-test-0123456789", port: "8787", https: &httpsAccess{identity: identity, port: "8788"}}
	for requested, wanted := range map[string]string{
		"poste.local:8787":  "https://poste.local:8788/?k=jeton-de-test-0123456789",
		"192.168.1.20:8787": "https://192.168.1.20:8788/?k=jeton-de-test-0123456789",
		"ailleurs.test":     "https://poste.local:8788/?k=jeton-de-test-0123456789",
	} {
		request := httptest.NewRequest(http.MethodGet, "/api/https", nil)
		request.Host = requested
		recorder := httptest.NewRecorder()
		server.httpsState(recorder, request)
		var state httpsState
		if err := json.NewDecoder(recorder.Body).Decode(&state); err != nil {
			t.Fatal(err)
		}
		if !state.Available || state.Secure || state.URL != wanted || state.Certificate != authorityPath {
			t.Errorf("depuis %s : %+v, lien attendu %s", requested, state, wanted)
		}
	}
}

func TestAuthorityCertificateIsServedForInstallation(t *testing.T) {
	identity, err := loadTLSIdentity(t.TempDir(), testHosts(), time.Now())
	if err != nil {
		t.Fatal(err)
	}
	server := &Server{https: &httpsAccess{identity: identity, port: "8788"}}
	recorder := httptest.NewRecorder()
	server.authorityCertificate(recorder, httptest.NewRequest(http.MethodGet, authorityPath, nil))
	if recorder.Code != http.StatusOK || recorder.Header().Get("Content-Type") != "application/x-x509-ca-cert" || recorder.Body.String() != string(identity.authorityPEM) {
		t.Errorf("certificat mal servi : %d %s", recorder.Code, recorder.Header().Get("Content-Type"))
	}
	if strings.Contains(recorder.Body.String(), "PRIVATE") {
		t.Error("la clé de l'autorité ne doit jamais sortir du PC")
	}
	// Sans connexion sécurisée, il n'y a rien à installer.
	recorder = httptest.NewRecorder()
	(&Server{}).authorityCertificate(recorder, httptest.NewRequest(http.MethodGet, authorityPath, nil))
	if recorder.Code != http.StatusNotFound {
		t.Errorf("code %d, 404 attendu", recorder.Code)
	}
}

// La page en HTTP et la page en HTTPS gardent chacune leur accès : passer à l'une ne ferme pas l'autre.
func TestEachProtocolKeepsItsOwnAccessCookie(t *testing.T) {
	hub, err := NewHub(newDemoRemote(), ConfigStore{})
	if err != nil {
		t.Fatal(err)
	}
	handler := (&Server{hub: hub, token: testToken, port: "8787", assets: fstest.MapFS{"index.html": {Data: []byte("régie")}}}).Handler()
	plain, secure := httptest.NewServer(handler), httptest.NewTLSServer(handler)
	defer plain.Close()
	defer secure.Close()

	login := func(server *httptest.Server) map[string]*http.Cookie {
		t.Helper()
		response, err := server.Client().Get(server.URL + "/?" + tokenParam + "=" + testToken)
		if err != nil {
			t.Fatal(err)
		}
		response.Body.Close()
		cookies := map[string]*http.Cookie{}
		for _, cookie := range response.Cookies() {
			cookies[cookie.Name] = cookie
		}
		return cookies
	}
	status := func(server *httptest.Server, cookie *http.Cookie) int {
		t.Helper()
		request, err := http.NewRequest(http.MethodGet, server.URL+"/api/https", nil)
		if err != nil {
			t.Fatal(err)
		}
		request.AddCookie(cookie)
		response, err := server.Client().Do(request)
		if err != nil {
			t.Fatal(err)
		}
		response.Body.Close()
		return response.StatusCode
	}

	inClear, encrypted := login(plain), login(secure)
	clearCookie, secureCookie := inClear[accessCookie(false)], encrypted[accessCookie(true)]
	if len(inClear) != 1 || clearCookie == nil || clearCookie.Secure {
		t.Fatalf("cookies de la page en HTTP : %+v", inClear)
	}
	if secureCookie == nil || !secureCookie.Secure || secureCookie.Name == clearCookie.Name {
		t.Fatalf("cookies de la page en HTTPS : %+v", encrypted)
	}
	// L'ancien cookie « Secure » posé sous le nom de la page en HTTP est retiré : il l'empêchait de poser le sien.
	if legacy := encrypted[accessCookie(false)]; legacy == nil || legacy.MaxAge >= 0 || !legacy.Secure {
		t.Errorf("l'ancien cookie devrait être retiré : %+v", legacy)
	}
	if got := status(plain, clearCookie); got != http.StatusOK {
		t.Errorf("page en HTTP avec son cookie : statut %d", got)
	}
	if got := status(secure, secureCookie); got != http.StatusOK {
		t.Errorf("page en HTTPS avec son cookie : statut %d", got)
	}
	// Le cookie de la page en clair a pu être lu sur le réseau : il ne vaut pas pour la page chiffrée.
	if got := status(secure, clearCookie); got != http.StatusUnauthorized {
		t.Errorf("cookie de la page en HTTP présenté en HTTPS : statut %d, 401 attendu", got)
	}
}
