package main

import (
	"errors"
	"strings"
)

// Générateur de QR code réduit à ce qu'il faut pour un lien : mode octets, correction
// d'erreurs L, versions 1 à 5 (106 octets au plus). À ces versions et à ce niveau, les
// données tiennent dans un seul bloc Reed-Solomon, ce qui évite tout entrelacement.

const (
	qrMaxVersion    = 5
	qrMasks         = 8
	qrFormatLevelL  = 0b01
	qrFormatPoly    = 0x537  // générateur du code BCH(15,5) de l'information de format
	qrFormatXor     = 0x5412 // masque fixe appliqué à l'information de format
	qrFieldPoly     = 0x11D  // polynôme du corps GF(256) de Reed-Solomon
	qrModeByte      = 0b0100
	qrFinderSize    = 7
	qrTimingLine    = 6
	qrNoForcedMask  = -1
	qrPenaltyRun    = 3
	qrPenaltyBlock  = 3
	qrPenaltyFinder = 40
	qrPenaltyShare  = 10
)

// Mots de code de données et de correction par version, au niveau L.
var (
	qrDataCodewords  = [qrMaxVersion + 1]int{0, 19, 34, 55, 80, 108}
	qrErrorCodewords = [qrMaxVersion + 1]int{0, 7, 10, 15, 20, 26}
)

var errQRTooLong = errors.New("texte trop long pour un QR code")

type qrMatrix struct {
	size     int
	dark     [][]bool
	reserved [][]bool // motifs fixes et zones de format : ni données ni masque
}

func newQRMatrix(version int) *qrMatrix {
	size := 17 + 4*version
	matrix := &qrMatrix{size: size, dark: make([][]bool, size), reserved: make([][]bool, size)}
	for row := range size {
		matrix.dark[row] = make([]bool, size)
		matrix.reserved[row] = make([]bool, size)
	}
	return matrix
}

func (m *qrMatrix) set(row, column int, dark bool) {
	m.dark[row][column] = dark
	m.reserved[row][column] = true
}

// drawSquares trace des carrés concentriques alternés autour d'un centre : `radius` 3
// avec bord clair pour un motif de repérage, 2 pour un motif d'alignement.
func (m *qrMatrix) drawSquares(centerRow, centerColumn, radius int, withSeparator bool) {
	reach := radius
	if withSeparator {
		reach++
	}
	for dr := -reach; dr <= reach; dr++ {
		for dc := -reach; dc <= reach; dc++ {
			row, column := centerRow+dr, centerColumn+dc
			if row < 0 || row >= m.size || column < 0 || column >= m.size {
				continue
			}
			ring := max(abs(dr), abs(dc))
			m.set(row, column, ring != radius-1 && ring <= radius)
		}
	}
}

func abs(value int) int {
	if value < 0 {
		return -value
	}
	return value
}

func (m *qrMatrix) drawFunctionPatterns(version int) {
	last := m.size - 1
	center := qrFinderSize / 2
	m.drawSquares(center, center, center, true)
	m.drawSquares(center, last-center, center, true)
	m.drawSquares(last-center, center, center, true)
	for i := qrFinderSize + 1; i < m.size-qrFinderSize-1; i++ {
		m.set(qrTimingLine, i, i%2 == 0)
		m.set(i, qrTimingLine, i%2 == 0)
	}
	if version >= 2 {
		m.drawSquares(m.size-qrFinderSize, m.size-qrFinderSize, 2, false)
	}
	m.drawFormat(0) // réserve les zones de format, réécrites une fois le masque choisi
}

// drawFormat écrit l'information de format (niveau L + masque) en deux exemplaires.
func (m *qrMatrix) drawFormat(mask int) {
	data := qrFormatLevelL<<3 | mask
	remainder := data
	for range 10 {
		remainder = remainder<<1 ^ (remainder>>9)*qrFormatPoly
	}
	bits := (data<<10 | remainder) ^ qrFormatXor
	bit := func(i int) bool { return bits>>i&1 == 1 }

	for i := 0; i <= 5; i++ {
		m.set(i, 8, bit(i))
	}
	m.set(7, 8, bit(6))
	m.set(8, 8, bit(7))
	m.set(8, 7, bit(8))
	for i := 9; i < 15; i++ {
		m.set(8, 14-i, bit(i))
	}
	for i := 0; i < 8; i++ {
		m.set(8, m.size-1-i, bit(i))
	}
	for i := 8; i < 15; i++ {
		m.set(m.size-15+i, 8, bit(i))
	}
	m.set(m.size-8, 8, true) // module toujours sombre
}

// placeData dépose les mots de code en zigzag, par paires de colonnes de droite à gauche.
func (m *qrMatrix) placeData(codewords []byte) {
	index := 0
	upward := true
	for right := m.size - 1; right >= 1; right -= 2 {
		if right == qrTimingLine {
			right--
		}
		for step := range m.size {
			row := step
			if upward {
				row = m.size - 1 - step
			}
			for _, column := range [2]int{right, right - 1} {
				if m.reserved[row][column] {
					continue
				}
				if index < len(codewords)*8 {
					m.dark[row][column] = codewords[index/8]>>(7-index%8)&1 == 1
				}
				index++
			}
		}
		upward = !upward
	}
}

func qrMaskHits(mask, row, column int) bool {
	switch mask {
	case 0:
		return (row+column)%2 == 0
	case 1:
		return row%2 == 0
	case 2:
		return column%3 == 0
	case 3:
		return (row+column)%3 == 0
	case 4:
		return (row/2+column/3)%2 == 0
	case 5:
		return row*column%2+row*column%3 == 0
	case 6:
		return (row*column%2+row*column%3)%2 == 0
	default:
		return ((row+column)%2+row*column%3)%2 == 0
	}
}

// applyMask inverse les modules de données visés par le masque (opération réversible).
func (m *qrMatrix) applyMask(mask int) {
	for row := range m.size {
		for column := range m.size {
			if !m.reserved[row][column] && qrMaskHits(mask, row, column) {
				m.dark[row][column] = !m.dark[row][column]
			}
		}
	}
}

// linePenalty note une ligne ou une colonne : suites de 5 modules identiques ou plus,
// et faux motifs de repérage (1011101 bordé de quatre modules clairs).
func linePenalty(line []bool) int {
	penalty := 0
	run := 1
	for i := 1; i <= len(line); i++ {
		if i < len(line) && line[i] == line[i-1] {
			run++
			continue
		}
		if run >= 5 {
			penalty += qrPenaltyRun + run - 5
		}
		run = 1
	}
	finder := [...]bool{true, false, true, true, true, false, true}
	for start := 0; start+len(finder) <= len(line); start++ {
		if !matches(line[start:], finder[:]) {
			continue
		}
		if clearRun(line, start-4, start) || clearRun(line, start+len(finder), start+len(finder)+4) {
			penalty += qrPenaltyFinder
		}
	}
	return penalty
}

func matches(line, pattern []bool) bool {
	for i, want := range pattern {
		if line[i] != want {
			return false
		}
	}
	return true
}

// clearRun dit si les modules [from, to) existent tous et sont clairs.
func clearRun(line []bool, from, to int) bool {
	if from < 0 || to > len(line) {
		return false
	}
	for _, dark := range line[from:to] {
		if dark {
			return false
		}
	}
	return true
}

// penalty note la lisibilité du symbole : plus la note est basse, mieux il se lit.
func (m *qrMatrix) penalty() int {
	penalty := 0
	darkCount := 0
	column := make([]bool, m.size)
	for i := range m.size {
		penalty += linePenalty(m.dark[i])
		for row := range m.size {
			column[row] = m.dark[row][i]
			if column[row] {
				darkCount++
			}
		}
		penalty += linePenalty(column)
	}
	for row := 0; row < m.size-1; row++ {
		for col := 0; col < m.size-1; col++ {
			color := m.dark[row][col]
			if color == m.dark[row][col+1] && color == m.dark[row+1][col] && color == m.dark[row+1][col+1] {
				penalty += qrPenaltyBlock
			}
		}
	}
	share := darkCount * 100 / (m.size * m.size)
	return penalty + abs(share-50)/5*qrPenaltyShare
}

// reedSolomon calcule les mots de code de correction d'un bloc de données.
func reedSolomon(data []byte, count int) []byte {
	multiply := func(a, b byte) byte {
		var product int
		for bit := 7; bit >= 0; bit-- {
			product = product<<1 ^ (product>>7)*qrFieldPoly
			if b>>bit&1 == 1 {
				product ^= int(a)
			}
		}
		return byte(product)
	}
	generator := make([]byte, count) // coefficients, terme dominant implicite
	generator[count-1] = 1
	root := byte(1)
	for range count {
		for i := range generator {
			generator[i] = multiply(generator[i], root)
			if i+1 < count {
				generator[i] ^= generator[i+1]
			}
		}
		root = multiply(root, 2)
	}
	remainder := make([]byte, count)
	for _, value := range data {
		factor := value ^ remainder[0]
		copy(remainder, remainder[1:])
		remainder[count-1] = 0
		for i := range remainder {
			remainder[i] ^= multiply(generator[i], factor)
		}
	}
	return remainder
}

// qrCodewords met le texte en mots de code : en-tête, données, bourrage, correction.
func qrCodewords(text []byte, version int) []byte {
	capacity := qrDataCodewords[version]
	data := make([]byte, 0, capacity+qrErrorCodewords[version])
	// 4 bits de mode + 8 bits de longueur décalent tout le flux d'un demi-octet.
	data = append(data, qrModeByte<<4|byte(len(text)>>4))
	previous := byte(len(text))
	for _, value := range text {
		data = append(data, previous<<4|value>>4)
		previous = value
	}
	data = append(data, previous<<4) // demi-octet final + terminateur
	for pad := 0; len(data) < capacity; pad++ {
		data = append(data, [2]byte{0xEC, 0x11}[pad%2])
	}
	return append(data, reedSolomon(data, qrErrorCodewords[version])...)
}

// encodeQR renvoie la matrice du QR code (true = module sombre) et le masque retenu.
// forcedMask impose un masque (tests) ; qrNoForcedMask laisse choisir le plus lisible.
func encodeQR(text string, forcedMask int) ([][]bool, int, error) {
	version := 1
	for version <= qrMaxVersion && len(text) > qrDataCodewords[version]-2 {
		version++
	}
	if version > qrMaxVersion {
		return nil, 0, errQRTooLong
	}
	matrix := newQRMatrix(version)
	matrix.drawFunctionPatterns(version)
	matrix.placeData(qrCodewords([]byte(text), version))

	best, bestPenalty := forcedMask, 0
	if forcedMask == qrNoForcedMask {
		for mask := range qrMasks {
			matrix.applyMask(mask)
			matrix.drawFormat(mask)
			if penalty := matrix.penalty(); best == qrNoForcedMask || penalty < bestPenalty {
				best, bestPenalty = mask, penalty
			}
			matrix.applyMask(mask)
		}
	}
	matrix.applyMask(best)
	matrix.drawFormat(best)
	return matrix.dark, best, nil
}

// qrRows met la matrice sous forme de lignes de '0' et '1', faciles à transmettre en JSON.
func qrRows(matrix [][]bool) []string {
	rows := make([]string, len(matrix))
	for i, line := range matrix {
		var row strings.Builder
		for _, dark := range line {
			if dark {
				row.WriteByte('1')
			} else {
				row.WriteByte('0')
			}
		}
		rows[i] = row.String()
	}
	return rows
}
