// Égaliseur paramétrique : ses bandes, et la courbe qu'elles dessinent. La courbe est
// calculée ici avec les formules classiques des filtres du second ordre ; elle donne
// l'allure du réglage, pas la mesure exacte de ce que fait Voicemeeter.

export interface EqCell {
  on: boolean;
  type: number;   // rang dans EQ_TYPES
  f: number;      // en hertz
  gain: number;   // en dB
  q: number;
}

// Dans l'ordre des valeurs de Voicemeeter, de 0 à 6.
export const EQ_TYPES = ["Cloche", "Réjecteur", "Passe-bande", "Passe-bas", "Passe-haut", "Plateau grave", "Plateau aigu"];
const [PEAK, NOTCH, BAND_PASS, LOW_PASS, HIGH_PASS, LOW_SHELF, HIGH_SHELF] = [0, 1, 2, 3, 4, 5, 6];

export const EQ_FREQ_MIN = 20;
export const EQ_FREQ_MAX = 20000;
export const EQ_GAIN_MAX = 12;
export const EQ_Q_MIN = 1;
export const EQ_Q_MAX = 100;

const SAMPLE_RATE = 48000;
const FIXED_Q = Math.SQRT1_2;   // passe-bas, passe-haut et plateaux : leur largeur ne se règle pas
const FLOOR_DB = -40;           // un réjecteur descend sans fin : la courbe s'arrête là

// Seuls la cloche et les plateaux ont un gain ; les autres filtres coupent.
export const hasGain = (type: number) => type === PEAK || type === LOW_SHELF || type === HIGH_SHELF;
// La largeur se règle sur la cloche, le réjecteur et le passe-bande.
export const hasWidth = (type: number) => type === PEAK || type === NOTCH || type === BAND_PASS;

// Coefficients du filtre d'une bande : numérateur puis dénominateur.
function coefficients({ type, f, gain, q }: EqCell): [number, number, number, number, number, number] {
  const angle = (2 * Math.PI * f) / SAMPLE_RATE;
  const cos = Math.cos(angle);
  const alpha = Math.sin(angle) / (2 * (hasWidth(type) ? q : FIXED_Q));
  const amount = 10 ** (gain / 40);
  const slope = 2 * Math.sqrt(amount) * alpha;
  switch (type) {
    case NOTCH: return [1, -2 * cos, 1, 1 + alpha, -2 * cos, 1 - alpha];
    case BAND_PASS: return [alpha, 0, -alpha, 1 + alpha, -2 * cos, 1 - alpha];
    case LOW_PASS: return [(1 - cos) / 2, 1 - cos, (1 - cos) / 2, 1 + alpha, -2 * cos, 1 - alpha];
    case HIGH_PASS: return [(1 + cos) / 2, -(1 + cos), (1 + cos) / 2, 1 + alpha, -2 * cos, 1 - alpha];
    case LOW_SHELF: return [
      amount * (amount + 1 - (amount - 1) * cos + slope), 2 * amount * (amount - 1 - (amount + 1) * cos), amount * (amount + 1 - (amount - 1) * cos - slope),
      amount + 1 + (amount - 1) * cos + slope, -2 * (amount - 1 + (amount + 1) * cos), amount + 1 + (amount - 1) * cos - slope,
    ];
    case HIGH_SHELF: return [
      amount * (amount + 1 + (amount - 1) * cos + slope), -2 * amount * (amount - 1 + (amount + 1) * cos), amount * (amount + 1 + (amount - 1) * cos - slope),
      amount + 1 - (amount - 1) * cos + slope, 2 * (amount - 1 - (amount + 1) * cos), amount + 1 - (amount - 1) * cos - slope,
    ];
    default: return [1 + alpha * amount, -2 * cos, 1 - alpha * amount, 1 + alpha / amount, -2 * cos, 1 - alpha / amount];
  }
}

// Carré du module d'un polynôme du second ordre sur le cercle unité.
const power = (c0: number, c1: number, c2: number, cos: number, cos2: number) => c0 * c0 + c1 * c1 + c2 * c2 + 2 * (c0 * c1 + c1 * c2) * cos + 2 * c0 * c2 * cos2;

// Ce que les bandes actives font à une fréquence, en dB.
export function eqResponse(cells: readonly EqCell[], frequency: number) {
  const angle = (2 * Math.PI * frequency) / SAMPLE_RATE;
  const [cos, cos2] = [Math.cos(angle), Math.cos(2 * angle)];
  let total = 0;
  for (const cell of cells) {
    if (!cell.on) continue;
    const [b0, b1, b2, a0, a1, a2] = coefficients(cell);
    total += Math.max(FLOOR_DB, 10 * Math.log10(Math.max(power(b0, b1, b2, cos, cos2) / power(a0, a1, a2, cos, cos2), 1e-12)));
  }
  return total;
}

// Échelle logarithmique : place d'une valeur entre ses bornes, de 0 à 1, et l'inverse.
export const toLogShare = (value: number, low: number, high: number) => Math.log(value / low) / Math.log(high / low);
export const fromLogShare = (share: number, low: number, high: number) => low * (high / low) ** share;

export function formatFrequency(frequency: number) {
  if (frequency < 1000) return `${Math.round(frequency)} Hz`;
  return `${(frequency / 1000).toLocaleString("fr-FR", { maximumFractionDigits: frequency < 10000 ? 2 : 1 })} kHz`;
}
