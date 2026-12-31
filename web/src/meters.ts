import { toFraction } from "./lib/format";
import type { Bank, Levels } from "./types";

// VU-mètres. Les niveaux arrivent 25 fois par seconde : ils sont écrits directement sur
// les éléments qui les montrent, sans passer par React, qui n'a pas à redessiner l'écran à
// ce rythme. Une même voie peut avoir plusieurs vumètres : son fader sur la console, sa
// carte sur la page des liens.

const METER_FLOOR_DB = -60;
const METER_RELEASE_DB = 1.5;   // descente par rafraîchissement (≈ 37 dB/s)
const PEAK_HOLD_MS = 1200;
const PEAK_FALL_DB = 1;

interface Meter {
  index: number;          // numéro de la voie dans Voicemeeter
  element: HTMLElement | SVGElement;
  shown: number;
  peak: number;
  peakAt: number;
}

const meters: Record<Bank, Set<Meter>> = { strips: new Set(), buses: new Set() };
let loudestBus = METER_FLOOR_DB;   // la sortie la plus forte, au dernier relevé

// Le niveau de la sortie la plus forte, de 0 à 1 : de quoi faire suivre le son à un décor.
export const outputLevel = () => toFraction(loudestBus);

// À poser en `ref` sur l'élément qui montre le niveau d'une voie : il reçoit --level
// (niveau instantané) et --peak (crête tenue), de 0 à 1, et dit s'il y a du signal.
export function meterRef(bank: Bank, index: number) {
  return (element: HTMLElement | SVGElement | null) => {
    if (!element) return;
    const meter: Meter = { index, element, shown: METER_FLOOR_DB, peak: METER_FLOOR_DB, peakAt: 0 };
    meters[bank].add(meter);
    return () => { meters[bank].delete(meter); };
  };
}

// Montée immédiate, descente progressive, crête tenue un instant.
function showLevel(meter: Meter, tenths: number) {
  const now = performance.now();
  const level = Math.max(METER_FLOOR_DB, tenths / 10);
  meter.shown = Math.max(level, meter.shown - METER_RELEASE_DB);
  if (level >= meter.peak) {
    meter.peak = level;
    meter.peakAt = now;
  } else if (now - meter.peakAt > PEAK_HOLD_MS) {
    meter.peak = Math.max(level, meter.peak - PEAK_FALL_DB);
  }
  const { element } = meter;
  element.style.setProperty("--level", String(toFraction(meter.shown)));
  element.style.setProperty("--peak", String(toFraction(meter.peak)));
  element.dataset.signal = String(meter.peak > METER_FLOOR_DB + 0.5);
  element.dataset.clip = String(meter.peak > 0);
}

export function applyLevels(levels: Levels) {
  loudestBus = levels.b.reduce((loudest, tenths) => Math.max(loudest, tenths / 10), METER_FLOOR_DB);
  for (const meter of meters.strips) showLevel(meter, levels.s[meter.index] ?? METER_FLOOR_DB * 10);
  for (const meter of meters.buses) showLevel(meter, levels.b[meter.index] ?? METER_FLOOR_DB * 10);
}
