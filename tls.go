package main

import (
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/tls"
	"crypto/x509"
	"crypto/x509/pkix"
	"encoding/pem"
	"errors"
	"fmt"
	"math/big"
	"net"
	"os"
	"path/filepath"
	"slices"
	"time"
)

// Connexion sécurisée sur le réseau local. Safari réserve plusieurs fonctions aux pages en
// HTTPS (garder l'écran allumé, le micro…). Aucune autorité publique ne signe un nom en
// .local : Régie crée donc la sienne, à installer une fois sur chaque appareil, et s'en
// sert pour signer le certificat de son serveur.
//
// La clé de cette autorité reste sur le PC : un appareil qui lui fait confiance accepterait
// tout ce qu'elle signe. Elle est donc bridée par des contraintes de noms : elle ne vaut
// que pour le nom du PC, localhost et les adresses privées, jamais pour un site d'Internet.

const (
	authorityValidity = 10 * 365 * 24 * time.Hour
	serverValidity    = 800 * 24 * time.Hour // iOS refuse un certificat de serveur de plus de 825 jours
	serverRenewBefore = 30 * 24 * time.Hour
	backdate          = time.Hour // tolère une horloge d'appareil un peu en retard

	authorityCertFile = "https-ca.crt"
	authorityKeyFile  = "https-ca.secret"
	serverCertFile    = "https-server.crt"
	serverKeyFile     = "https-server.secret"

	pemCertificate = "CERTIFICATE"
	pemPrivateKey  = "EC PRIVATE KEY"
	localhostName  = "localhost"
)

// Les plages d'adresses que l'autorité a le droit de signer : boucle locale et réseaux privés.
var privateRanges = []string{"127.0.0.0/8", "10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16", "169.254.0.0/16"}

// tlsHosts dit sous quels noms et adresses le serveur est joint sur le réseau local.
type tlsHosts struct {
	names     []string
	addresses []net.IP
}

// localTLSHosts réunit le nom du PC en .local, localhost et les adresses privées du moment.
func localTLSHosts() tlsHosts {
	hosts := tlsHosts{names: []string{localhostName}, addresses: []net.IP{net.IPv4(127, 0, 0, 1)}}
	if name, err := os.Hostname(); err == nil {
		if local, ok := localName(name); ok {
			hosts.names = append([]string{local}, hosts.names...)
		}
	}
	for _, address := range localAddresses() {
		if ip := net.ParseIP(address); ip != nil {
			hosts.addresses = append(hosts.addresses, ip)
		}
	}
	return hosts
}

// tlsIdentity est ce qu'il faut pour servir en HTTPS, et pour qu'un appareil s'y fie.
type tlsIdentity struct {
	authorityPEM []byte          // certificat de l'autorité, à installer sur les appareils
	certificate  tls.Certificate // certificat du serveur et sa clé
	leaf         *x509.Certificate
}

// covers dit si le certificat du serveur vaut pour ce nom ou cette adresse.
func (identity *tlsIdentity) covers(host string) bool {
	return identity.leaf.VerifyHostname(host) == nil
}

// loadTLSIdentity relit l'autorité et le certificat du serveur, et crée ce qui manque. Le
// certificat du serveur est refait quand il approche de sa fin ou que le PC a changé
// d'adresse ; l'autorité, seulement si le PC a changé de nom, car chaque appareil doit
// alors la réinstaller.
func loadTLSIdentity(directory string, hosts tlsHosts, now time.Time) (*tlsIdentity, error) {
	authority, authorityKey, err := readPair(directory, authorityCertFile, authorityKeyFile)
	if err != nil || !authorityPermits(authority, hosts, now) {
		if authority, authorityKey, err = createAuthority(hosts, now); err != nil {
			return nil, err
		}
		if err := writePair(directory, authorityCertFile, authorityKeyFile, authority, authorityKey); err != nil {
			return nil, err
		}
	}
	server, serverKey, err := readPair(directory, serverCertFile, serverKeyFile)
	if err != nil || !serverStillGood(server, authority, hosts, now) {
		if server, serverKey, err = createServerCertificate(authority, authorityKey, hosts, now); err != nil {
			return nil, err
		}
		if err := writePair(directory, serverCertFile, serverKeyFile, server, serverKey); err != nil {
			return nil, err
		}
	}
	return &tlsIdentity{
		authorityPEM: pem.EncodeToMemory(&pem.Block{Type: pemCertificate, Bytes: authority.Raw}),
		certificate:  tls.Certificate{Certificate: [][]byte{server.Raw}, PrivateKey: serverKey, Leaf: server},
		leaf:         server,
	}, nil
}

func authorityPermits(authority *x509.Certificate, hosts tlsHosts, now time.Time) bool {
	if !authority.IsCA || now.After(authority.NotAfter.Add(-serverValidity)) {
		return false
	}
	for _, name := range hosts.names {
		if !slices.Contains(authority.PermittedDNSDomains, name) {
			return false
		}
	}
	return true
}

func serverStillGood(server, authority *x509.Certificate, hosts tlsHosts, now time.Time) bool {
	if now.After(server.NotAfter.Add(-serverRenewBefore)) {
		return false
	}
	roots := x509.NewCertPool()
	roots.AddCert(authority)
	if _, err := server.Verify(x509.VerifyOptions{Roots: roots, CurrentTime: now, KeyUsages: []x509.ExtKeyUsage{x509.ExtKeyUsageServerAuth}}); err != nil {
		return false
	}
	for _, name := range hosts.names {
		if server.VerifyHostname(name) != nil {
			return false
		}
	}
	for _, address := range hosts.addresses {
		if server.VerifyHostname(address.String()) != nil {
			return false
		}
	}
	return true
}

func createAuthority(hosts tlsHosts, now time.Time) (*x509.Certificate, *ecdsa.PrivateKey, error) {
	key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		return nil, nil, err
	}
	serial, err := randomSerial()
	if err != nil {
		return nil, nil, err
	}
	ranges := make([]*net.IPNet, 0, len(privateRanges))
	for _, cidr := range privateRanges {
		_, network, err := net.ParseCIDR(cidr)
		if err != nil {
			return nil, nil, err
		}
		ranges = append(ranges, network)
	}
	template := &x509.Certificate{
		SerialNumber:                serial,
		Subject:                     pkix.Name{Organization: []string{appTitle}, CommonName: fmt.Sprintf("%s (%s)", appTitle, hosts.names[0])},
		NotBefore:                   now.Add(-backdate),
		NotAfter:                    now.Add(authorityValidity),
		IsCA:                        true,
		BasicConstraintsValid:       true,
		MaxPathLenZero:              true,
		KeyUsage:                    x509.KeyUsageCertSign | x509.KeyUsageCRLSign,
		PermittedDNSDomainsCritical: true,
		PermittedDNSDomains:         slices.Clone(hosts.names),
		PermittedIPRanges:           ranges,
	}
	return signCertificate(template, template, &key.PublicKey, key, key)
}

func createServerCertificate(authority *x509.Certificate, authorityKey *ecdsa.PrivateKey, hosts tlsHosts, now time.Time) (*x509.Certificate, *ecdsa.PrivateKey, error) {
	key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		return nil, nil, err
	}
	serial, err := randomSerial()
	if err != nil {
		return nil, nil, err
	}
	template := &x509.Certificate{
		SerialNumber:          serial,
		Subject:               pkix.Name{Organization: []string{appTitle}, CommonName: hosts.names[0]},
		NotBefore:             now.Add(-backdate),
		NotAfter:              now.Add(serverValidity),
		BasicConstraintsValid: true,
		KeyUsage:              x509.KeyUsageDigitalSignature,
		ExtKeyUsage:           []x509.ExtKeyUsage{x509.ExtKeyUsageServerAuth},
		DNSNames:              slices.Clone(hosts.names),
		IPAddresses:           slices.Clone(hosts.addresses),
	}
	return signCertificate(template, authority, &key.PublicKey, authorityKey, key)
}

// signCertificate signe `template` avec la clé de `parent` et rend le certificat relu, avec
// la clé `own` qui lui appartient.
func signCertificate(template, parent *x509.Certificate, public *ecdsa.PublicKey, signer, own *ecdsa.PrivateKey) (*x509.Certificate, *ecdsa.PrivateKey, error) {
	raw, err := x509.CreateCertificate(rand.Reader, template, parent, public, signer)
	if err != nil {
		return nil, nil, err
	}
	certificate, err := x509.ParseCertificate(raw)
	if err != nil {
		return nil, nil, err
	}
	return certificate, own, nil
}

func randomSerial() (*big.Int, error) {
	const serialBits = 127
	return rand.Int(rand.Reader, new(big.Int).Lsh(big.NewInt(1), serialBits))
}

var errBadPEM = errors.New("fichier de certificat illisible")

func readPair(directory, certFile, keyFile string) (*x509.Certificate, *ecdsa.PrivateKey, error) {
	certBlock, err := readPEM(filepath.Join(directory, certFile), pemCertificate)
	if err != nil {
		return nil, nil, err
	}
	keyBlock, err := readPEM(filepath.Join(directory, keyFile), pemPrivateKey)
	if err != nil {
		return nil, nil, err
	}
	certificate, err := x509.ParseCertificate(certBlock)
	if err != nil {
		return nil, nil, err
	}
	key, err := x509.ParseECPrivateKey(keyBlock)
	if err != nil {
		return nil, nil, err
	}
	public, ok := certificate.PublicKey.(*ecdsa.PublicKey)
	if !ok || !public.Equal(&key.PublicKey) {
		return nil, nil, errBadPEM
	}
	return certificate, key, nil
}

func readPEM(path, kind string) ([]byte, error) {
	content, err := os.ReadFile(path)
	if err != nil {
		return nil, err
	}
	block, _ := pem.Decode(content)
	if block == nil || block.Type != kind {
		return nil, errBadPEM
	}
	return block.Bytes, nil
}

func writePair(directory, certFile, keyFile string, certificate *x509.Certificate, key *ecdsa.PrivateKey) error {
	encoded, err := x509.MarshalECPrivateKey(key)
	if err != nil {
		return err
	}
	// La clé d'abord : un certificat sans sa clé serait relu comme un fichier abîmé.
	if err := os.WriteFile(filepath.Join(directory, keyFile), pem.EncodeToMemory(&pem.Block{Type: pemPrivateKey, Bytes: encoded}), 0o600); err != nil {
		return err
	}
	return os.WriteFile(filepath.Join(directory, certFile), pem.EncodeToMemory(&pem.Block{Type: pemCertificate, Bytes: certificate.Raw}), 0o644)
}

// newTLSListener écoute en HTTPS avec le certificat du serveur.
func newTLSListener(address string, identity *tlsIdentity) (net.Listener, error) {
	listener, err := net.Listen("tcp", address)
	if err != nil {
		return nil, err
	}
	return tls.NewListener(listener, &tls.Config{Certificates: []tls.Certificate{identity.certificate}, MinVersion: tls.VersionTLS12}), nil
}
