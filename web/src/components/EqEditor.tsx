import { useEffect, useRef, useState, type PointerEvent } from "react";
import { getJSON, post } from "../api";
import {
  EQ_FREQ_MAX, EQ_FREQ_MIN, EQ_GAIN_MAX, EQ_Q_MAX, EQ_Q_MIN, EQ_TYPES,
  eqResponse, formatFrequency, fromLogShare, hasGain, hasWidth, toLogShare, type EqCell,
} from "../lib/eq";
import { clamp, formatGain } from "../lib/format";
import { createLatestSender } from "../lib/latest";
import { TARGETS, type Bank } from "../types";
import { report } from "../ui";

// Éditeur de l'égaliseur d'une voie : six bandes posées sur une courbe. On glisse le point
// d'une bande (fréquence de gauche à droite, gain de bas en haut), ou on la règle par ses
// curseurs. Les bandes sont lues à l'ouverture ; chaque réglage part aussitôt vers le PC.

const SCALE_DB = 15;          // la courbe montre de −15 à +15 dB
const CURVE_POINTS = 160;
const GRAB_RADIUS = 34;       // distance, en pixels, à laquelle un doigt attrape un point
const FIRST_SIZE: Size = { width: 640, height: 240 };   // avant la première mesure du cadre
const SLIDER_STEPS = 1000;    // finesse des curseurs à échelle logarithmique
const GRID_FREQUENCIES = [50, 100, 200, 500, 1000, 2000, 5000, 10000];
const GRID_GAINS = [-12, -6, 0, 6, 12];

// Le dessin se fait à la taille réelle du cadre, un pixel pour une unité : le point d'une
// bande est exactement sous le doigt, quelle que soit la largeur de l'écran.
interface Size { width: number; height: number }

function scales({ width, height }: Size) {
  const xOf = (frequency: number) => toLogShare(frequency, EQ_FREQ_MIN, EQ_FREQ_MAX) * width;
  const yOf = (decibels: number) => height / 2 - (clamp(decibels, -SCALE_DB, SCALE_DB) / SCALE_DB) * (height / 2);
  return {
    xOf,
    yOf,
    pointOf: (cell: EqCell) => ({ x: xOf(cell.f), y: yOf(hasGain(cell.type) ? cell.gain : 0) }),
    frequencyAt: (x: number) => Math.round(fromLogShare(clamp(x / width, 0, 1), EQ_FREQ_MIN, EQ_FREQ_MAX)),
    // Le gain se pose au demi-dB.
    gainAt: (y: number) => Math.round(clamp((height / 2 - y) / (height / 2) * SCALE_DB, -EQ_GAIN_MAX, EQ_GAIN_MAX) * 2) / 2,
    curve: (cells: readonly EqCell[]) => {
      const steps = Array.from({ length: CURVE_POINTS + 1 }, (_, step) => {
        const frequency = fromLogShare(step / CURVE_POINTS, EQ_FREQ_MIN, EQ_FREQ_MAX);
        return `${(step / CURVE_POINTS * width).toFixed(1)},${yOf(eqResponse(cells, frequency)).toFixed(1)}`;
      });
      return `M${steps.join("L")}`;
    },
  };
}

// Suit la taille d'un élément à l'écran.
function useSize(): [ref: (element: SVGSVGElement | null) => void, size: Size] {
  const [size, setSize] = useState(FIRST_SIZE);
  const [element, setElement] = useState<SVGSVGElement | null>(null);
  useEffect(() => {
    if (!element) return;
    const measure = () => {
      const { width, height } = element.getBoundingClientRect();
      if (width > 0 && height > 0) setSize(current => (current.width === width && current.height === height ? current : { width, height }));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [element]);
  return [setElement, size];
}

interface CellRequest extends EqCell {
  target: string;
  index: number;
  cell: number;
}

const sendCell = createLatestSender<CellRequest>(request => post("/api/eq", request), report);

interface Props {
  bank: Bank;
  index: number;
  onUnavailable: () => void;   // les bandes ne se lisent pas : l'éditeur n'a rien à montrer
}

export function EqEditor({ bank, index, onUnavailable }: Props) {
  const target = TARGETS[bank];
  const [cells, setCells] = useState<EqCell[] | null>(null);
  const [selected, setSelected] = useState(0);
  const dragging = useRef<number | null>(null);
  const [curveRef, size] = useSize();
  const { xOf, yOf, pointOf, frequencyAt, gainAt, curve } = scales(size);
  const unavailable = useRef(onUnavailable);
  unavailable.current = onUnavailable;

  useEffect(() => {
    let current = true;
    getJSON<{ cells: EqCell[] }>(`/api/eq?target=${target}&index=${index}`)
      .then(({ cells: read }) => { if (current) setCells(read); })
      .catch((error: unknown) => {
        if (!current) return;
        report(error);
        unavailable.current();
      });
    return () => { current = false; };
  }, [target, index]);

  if (!cells) return <p className="link-scope" role="status">Lecture des bandes…</p>;

  const change = (position: number, next: EqCell) => {
    setCells(current => (current ?? []).map((cell, rank) => (rank === position ? next : cell)));
    sendCell(`${target}:${index}:${position}`, { target, index, cell: position, ...next });
  };
  const cell = cells[selected];
  const set = (part: Partial<EqCell>) => change(selected, { ...cell, ...part });
  const flatten = () => cells.forEach((other, position) => {
    if (other.gain !== 0) change(position, { ...other, gain: 0 });
  });

  const locate = (event: PointerEvent<SVGSVGElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    return { x: event.clientX - box.left, y: event.clientY - box.top };
  };
  const grab = (event: PointerEvent<SVGSVGElement>) => {
    if (event.button !== 0) return;
    const finger = locate(event);
    const distances = cells.map(other => Math.hypot(pointOf(other).x - finger.x, pointOf(other).y - finger.y));
    const nearest = distances.indexOf(Math.min(...distances));
    if (distances[nearest] > GRAB_RADIUS) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    dragging.current = nearest;
    setSelected(nearest);
  };
  const drag = (event: PointerEvent<SVGSVGElement>) => {
    const position = dragging.current;
    if (position === null || !event.currentTarget.hasPointerCapture(event.pointerId)) return;
    const finger = locate(event);
    const moved = cells[position];
    // Une bande sans gain ne se glisse que de gauche à droite.
    change(position, { ...moved, f: frequencyAt(finger.x), gain: hasGain(moved.type) ? gainAt(finger.y) : moved.gain });
  };
  const release = () => { dragging.current = null; };

  const logSlider = (value: number, low: number, high: number) => Math.round(toLogShare(clamp(value, low, high), low, high) * SLIDER_STEPS);
  return (
    <div className="eq-editor" data-eq={target}>
      <div className="eq-main">
        <svg
          ref={curveRef}
          className="eq-curve"
          viewBox={`0 0 ${size.width} ${size.height}`}
          role="img"
          aria-label="Courbe de l'égaliseur : glisse le point d'une bande pour la régler"
          onPointerDown={grab}
          onPointerMove={drag}
          onPointerUp={release}
          onPointerCancel={release}
        >
          {GRID_FREQUENCIES.map(frequency => (
            <g key={frequency}>
              <line className="eq-grid" x1={xOf(frequency)} x2={xOf(frequency)} y1={0} y2={size.height} />
              <text className="eq-tick" x={xOf(frequency) + 3} y={size.height - 5}>{frequency < 1000 ? frequency : `${frequency / 1000} k`}</text>
            </g>
          ))}
          {GRID_GAINS.map(gain => (
            <g key={gain}>
              <line className="eq-grid" data-zero={gain === 0} x1={0} x2={size.width} y1={yOf(gain)} y2={yOf(gain)} />
              <text className="eq-tick" x={4} y={yOf(gain) - 4}>{gain > 0 ? `+${gain}` : gain}</text>
            </g>
          ))}
          <path className="eq-line" d={curve(cells)} />
          {cells.map((other, position) => {
            const point = pointOf(other);
            return (
              <g key={position} className="eq-point" data-cell={position} data-selected={position === selected} data-on={other.on}>
                <circle cx={point.x} cy={point.y} r={13} />
                <text x={point.x} y={point.y + 4.5}>{position + 1}</text>
              </g>
            );
          })}
        </svg>

        <div className="eq-bands" role="group" aria-label="Bande à régler">
          {cells.map((other, position) => (
            <button key={position} type="button" className="toggle" data-band={position} aria-pressed={position === selected} onClick={() => setSelected(position)}>
              <strong>{position + 1}</strong>
              <span>{other.on ? formatFrequency(other.f) : "arrêtée"}</span>
            </button>
          ))}
      </div>
      </div>

      <div className="eq-side">
        <div className="eq-controls">
          <label className="link-row eq-filter">
            <span className="link-row-name">Filtre</span>
            <select id="eq-type" value={cell.type} onChange={event => set({ type: Number(event.target.value) })}>
              {EQ_TYPES.map((name, type) => <option key={name} value={type}>{name}</option>)}
            </select>
            <button type="button" id="eq-on" className="toggle link-effect-switch" aria-pressed={cell.on} onClick={() => set({ on: !cell.on })}>{cell.on ? "Active" : "Arrêtée"}</button>
          </label>
          <label className="link-row">
            <span className="link-row-name">Fréquence</span>
            <input
              id="eq-frequency"
              type="range"
              min={0}
              max={SLIDER_STEPS}
              value={logSlider(cell.f, EQ_FREQ_MIN, EQ_FREQ_MAX)}
              onChange={event => set({ f: Math.round(fromLogShare(Number(event.target.value) / SLIDER_STEPS, EQ_FREQ_MIN, EQ_FREQ_MAX)) })}
            />
            <output>{formatFrequency(cell.f)}</output>
          </label>
          <label className="link-row">
            <span className="link-row-name">Gain</span>
            <input id="eq-gain" type="range" min={-EQ_GAIN_MAX} max={EQ_GAIN_MAX} step={0.5} disabled={!hasGain(cell.type)} value={cell.gain} onChange={event => set({ gain: Number(event.target.value) })} />
            <output>{hasGain(cell.type) ? formatGain(cell.gain) : "—"}</output>
          </label>
          <label className="link-row">
            <span className="link-row-name">Largeur (Q)</span>
            <input
              id="eq-q"
              type="range"
              min={0}
              max={SLIDER_STEPS}
              disabled={!hasWidth(cell.type)}
              value={logSlider(cell.q, EQ_Q_MIN, EQ_Q_MAX)}
              onChange={event => set({ q: Math.round(fromLogShare(Number(event.target.value) / SLIDER_STEPS, EQ_Q_MIN, EQ_Q_MAX) * 10) / 10 })}
            />
            <output>{hasWidth(cell.type) ? cell.q.toLocaleString("fr-FR", { maximumFractionDigits: 1 }) : "—"}</output>
          </label>
        </div>

        <div className="eq-foot">
          <button type="button" id="eq-flat" className="sheet-action" onClick={flatten}>Tout à plat</button>
          <p className="link-note">Courbe indicative, calculée par Régie. Les réglages vont dans la mémoire en cours de l'égaliseur (A ou B), sur tous les canaux de la voie.</p>
        </div>
      </div>
    </div>
  );
}
