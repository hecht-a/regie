import { toFraction } from "./lib/format";
import type { Bank, Levels } from "./types";

// VU-mètres. Les niveaux arrivent 25 fois par seconde : ils sont écrits directement sur
// les faders, sans passer par React, qui n'a pas à redessiner la console à ce rythme.

const METER_FLOOR_DB = -60;
const METER_RELEASE_DB = 1.5;   // descente par rafraîchissement (≈ 37 dB/s)
const PEAK_HOLD_MS = 1200;
const PEAK_FALL_DB = 1;

interface Meter {
  fader: HTMLElement;
  shown: number;
  peak: number;
  peakAt: number;
}

const meters: Record<Bank, Map<number, Meter>> = { strips: new Map(), buses: new Map() };

// À poser en `ref` sur un fader : il reçoit alors les niveaux de sa voie.
export function meterRef(bank: Bank, index: number) {
  return (fader: HTMLElement | null) => {
    if (!fader) return;
    meters[bank].set(index, { fader, shown: METER_FLOOR_DB, peak: METER_FLOOR_DB, peakAt: 0 });
    return () => { meters[bank].delete(index); };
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
  const { fader } = meter;
  fader.style.setProperty("--level", String(toFraction(meter.shown)));
  fader.style.setProperty("--peak", String(toFraction(meter.peak)));
  fader.dataset.signal = String(meter.peak > METER_FLOOR_DB + 0.5);
  fader.dataset.clip = String(meter.peak > 0);
}

export function applyLevels(levels: Levels) {
  for (const [index, meter] of meters.strips) showLevel(meter, levels.s[index] ?? METER_FLOOR_DB * 10);
  for (const [index, meter] of meters.buses) showLevel(meter, levels.b[index] ?? METER_FLOOR_DB * 10);
}
