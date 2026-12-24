package main

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"os"
	"strings"
	"testing"
)

// Les empreintes de testdata/qr_reference.json viennent d'une bibliothèque de
// référence (Python « qrcode ») : chaque module doit être identique.
func TestEncodeQRMatchesTheReferenceImplementation(t *testing.T) {
	content, err := os.ReadFile("testdata/qr_reference.json")
	if err != nil {
		t.Fatal(err)
	}
	var cases []struct {
		Text    string `json:"text"`
		Mask    int    `json:"mask"`
		Version int    `json:"version"`
		Sha256  string `json:"sha256"`
	}
	if err := json.Unmarshal(content, &cases); err != nil {
		t.Fatal(err)
	}
	if len(cases) == 0 {
		t.Fatal("aucun cas de référence")
	}
	for _, reference := range cases {
		matrix, mask, err := encodeQR(reference.Text, reference.Mask)
		if err != nil {
			t.Fatalf("%q : %v", reference.Text, err)
		}
		if size := 17 + 4*reference.Version; len(matrix) != size || mask != reference.Mask {
			t.Errorf("%q : taille %d et masque %d ; attendu %d et %d", reference.Text, len(matrix), mask, size, reference.Mask)
			continue
		}
		sum := sha256.Sum256([]byte(strings.Join(qrRows(matrix), "\n")))
		if got := hex.EncodeToString(sum[:]); got != reference.Sha256 {
			t.Errorf("%q, masque %d, version %d : matrice différente de la référence", reference.Text, reference.Mask, reference.Version)
		}
	}
}

func TestEncodeQRChoosesAMaskAndRejectsLongText(t *testing.T) {
	link := "http://192.168.1.20:8787/?k=abcdefghjk"
	chosen, mask, err := encodeQR(link, qrNoForcedMask)
	if err != nil || mask < 0 || mask >= qrMasks {
		t.Fatalf("masque %d, erreur %v", mask, err)
	}
	// Le masque retenu doit redonner exactement la même matrice quand on l'impose.
	forced, _, _ := encodeQR(link, mask)
	if strings.Join(qrRows(chosen), "") != strings.Join(qrRows(forced), "") {
		t.Error("la matrice choisie diffère de celle du même masque imposé")
	}
	if _, _, err := encodeQR(strings.Repeat("x", 107), qrNoForcedMask); !errors.Is(err, errQRTooLong) {
		t.Errorf("107 octets : erreur %v ; attendu errQRTooLong", err)
	}
}
