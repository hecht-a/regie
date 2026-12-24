import { useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { clamp, GAIN_MAX, GAIN_MIN, GAIN_RANGE } from "../lib/format";
import { flushGain, holdChannel, nudgeGain, releaseChannel, setGain } from "../mixer";
import { getState } from "../store";
import type { Bank } from "../types";

const GAIN_KEY_STEP = 0.5;
const ENGAGE_DISTANCE_PX = 6;   // évite de bouger un fader en faisant défiler la page
const DOUBLE_TAP_MS = 350;      // double appui sur un fader : retour à 0 dB
const SNAP_DB = 0.7;            // aimant : à moins de 0,7 dB de zéro, le fader se cale sur 0 dB
const FINE_OFFSET_PX = 70;      // doigt écarté d'autant sur le côté : réglage fin
const FINE_FACTOR = 0.2;        // le fader va alors cinq fois moins vite
const KEY_STEPS: Record<string, number> = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 };

interface Drag {
  x: number;          // dernier point traité
  y: number;
  originX: number;    // axe du fader, pour mesurer l'écart du doigt
  originY: number;
  raw: number;        // gain visé, avant aimant
  engaged: boolean;
  vertical: boolean;
  travel: number;     // course du fader, en pixels
}

// Pilotage d'un fader en glissé relatif : poser le doigt ne change rien, seul le
// déplacement compte.
export function useFaderDrag(bank: Bank, index: number, vertical: boolean) {
  const drag = useRef<Drag | null>(null);
  const lastTap = useRef(0);
  const [dragging, setDragging] = useState(false);
  const [fine, setFine] = useState(false);

  const onPointerDown = (event: PointerEvent<HTMLElement>) => {
    if (event.button !== 0) return;
    drag.current = {
      x: event.clientX, y: event.clientY, originX: event.clientX, originY: event.clientY,
      raw: getState().view[bank][index].gain, engaged: false, vertical, travel: 1,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const onPointerMove = (event: PointerEvent<HTMLElement>) => {
    const current = drag.current;
    if (!current) return;
    const along = current.vertical ? current.y - event.clientY : event.clientX - current.x;
    if (!current.engaged) {
      if (Math.abs(along) < ENGAGE_DISTANCE_PX) return;
      // On repart du point d'engagement : aucun saut de volume.
      const fader = event.currentTarget;
      const capLength = parseFloat(getComputedStyle(fader).getPropertyValue("--cap")) || 0;
      Object.assign(current, {
        engaged: true, x: event.clientX, y: event.clientY,
        travel: Math.max(1, (current.vertical ? fader.clientHeight : fader.clientWidth) - capLength),
      });
      holdChannel(bank, index);
      setDragging(true);
      return;
    }
    // Doigt écarté sur le côté : réglage fin, sans aimant. Sinon le fader se cale sur
    // 0 dB quand il passe tout près.
    const across = Math.abs(current.vertical ? event.clientX - current.originX : event.clientY - current.originY);
    const isFine = across > FINE_OFFSET_PX;
    current.raw = clamp(current.raw + along / current.travel * GAIN_RANGE * (isFine ? FINE_FACTOR : 1), GAIN_MIN, GAIN_MAX);
    current.x = event.clientX;
    current.y = event.clientY;
    setFine(isFine);
    setGain(bank, index, !isFine && Math.abs(current.raw) < SNAP_DB ? 0 : current.raw);
  };

  const endDrag = (event: PointerEvent<HTMLElement>) => {
    const current = drag.current;
    if (!current) return;
    drag.current = null;
    setDragging(false);
    setFine(false);
    if (current.engaged) {
      flushGain(bank, index);
      releaseChannel(bank, index);
      lastTap.current = 0;
    } else if (event.type === "pointerup") {
      const now = performance.now();
      if (now - lastTap.current < DOUBLE_TAP_MS) {
        nudgeGain(bank, index, 0);
        lastTap.current = 0;
      } else {
        lastTap.current = now;
      }
    }
  };

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (!(event.key in KEY_STEPS)) return;
    event.preventDefault();
    nudgeGain(bank, index, getState().view[bank][index].gain + KEY_STEPS[event.key] * GAIN_KEY_STEP);
  };

  return {
    dragging,
    fine,
    handlers: { onPointerDown, onPointerMove, onPointerUp: endDrag, onPointerCancel: endDrag, onKeyDown },
  };
}
