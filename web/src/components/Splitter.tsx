import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type RefObject } from "react";
import { clamp } from "../lib/format";
import { readStored, STORAGE_KEYS, store } from "../lib/storage";
import { useStore } from "../store";

const MACROS_WIDTH_DEFAULT = 138;
const MACROS_WIDTH_MIN = 104;     // un bouton macro au moins
const MIXER_WIDTH_MIN = 260;      // largeur toujours laissée aux voies
const SPLITTER_KEY_STEP = 16;
const KEY_STEPS: Record<string, number> = { ArrowLeft: 1, ArrowRight: -1 };

// Poignée entre les voies et les macros (vue console) : la largeur choisie est retenue
// par appareil. `container` est la zone qu'elles se partagent.
export function Splitter({ container }: { container: RefObject<HTMLElement | null> }) {
  const hidden = useStore(state => !state.server?.macros.length);
  const splitter = useRef<HTMLDivElement>(null);
  const width = useRef(Number(readStored(STORAGE_KEYS.macrosWidth)) || MACROS_WIDTH_DEFAULT);
  const drag = useRef<{ x: number; width: number } | null>(null);
  const [dragging, setDragging] = useState(false);
  const [range, setRange] = useState({ now: width.current, largest: width.current });

  // Borne la largeur demandée à la place disponible, et l'applique.
  const apply = useCallback((wanted: number) => {
    const area = container.current;
    if (!area) return;
    const style = getComputedStyle(area);
    const available = area.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
    const largest = Math.max(MACROS_WIDTH_MIN, available - MIXER_WIDTH_MIN - (splitter.current?.offsetWidth ?? 0));
    width.current = clamp(Math.round(wanted), MACROS_WIDTH_MIN, largest);
    area.style.setProperty("--macros-width", `${width.current}px`);
    setRange({ now: width.current, largest });
  }, [container]);

  useEffect(() => {
    apply(width.current);
    // Une fenêtre plus étroite peut imposer de réduire la colonne.
    const onResize = () => apply(width.current);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [apply, hidden]);

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    drag.current = { x: event.clientX, width: width.current };
    event.currentTarget.setPointerCapture(event.pointerId);
    setDragging(true);
  };
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    // Glisser vers la gauche agrandit les macros, vers la droite les voies.
    if (drag.current) apply(drag.current.width - (event.clientX - drag.current.x));
  };
  const endDrag = () => {
    if (!drag.current) return;
    drag.current = null;
    setDragging(false);
    store(STORAGE_KEYS.macrosWidth, String(width.current));
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = KEY_STEPS[event.code];
    if (step === undefined) return;
    event.preventDefault();
    apply(width.current + step * SPLITTER_KEY_STEP);
    store(STORAGE_KEYS.macrosWidth, String(width.current));
  };

  return (
    <div
      ref={splitter}
      id="splitter"
      className="splitter"
      role="separator"
      aria-orientation="vertical"
      aria-label="Largeur de la colonne des macros"
      aria-valuemin={MACROS_WIDTH_MIN}
      aria-valuemax={range.largest}
      aria-valuenow={range.now}
      tabIndex={0}
      hidden={hidden}
      data-dragging={dragging}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onKeyDown={onKeyDown}
    />
  );
}
