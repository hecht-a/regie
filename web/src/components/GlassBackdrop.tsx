import type { CSSProperties } from "react";
import { useCoverTint } from "../hooks/useCoverTint";
import { useStore } from "../store";

// Le fond de l'habillage « Verre » : quatre grandes taches de couleur derrière toute
// l'interface. Elles prennent la teinte de la pochette du morceau en cours et trois teintes
// voisines (du même côté du cercle des couleurs, pour rester accordées) ; sans morceau, un jeu de bleus et de violets. Ce sont de simples dégradés, que le
// verre sait relire pour les déformer.

type Rgb = readonly [number, number, number];

const DEFAULT_BLOBS: readonly Rgb[] = [[47, 107, 255], [122, 76, 255], [25, 182, 166], [58, 160, 255]];
// Décalage de teinte (degrés), saturation et clarté (facteurs) de chaque tache par rapport à la pochette.
const VARIANTS: readonly (readonly [hue: number, saturation: number, lightness: number])[] = [[0, 1.1, 1], [-24, 1, 0.74], [-52, 0.9, 0.78], [20, 1, 1.12]];

function toHsl([r, g, b]: Rgb): [number, number, number] {
  const [x, y, z] = [r / 255, g / 255, b / 255];
  const max = Math.max(x, y, z);
  const min = Math.min(x, y, z);
  const lightness = (max + min) / 2;
  const spread = max - min;
  if (spread === 0) return [0, 0, lightness];
  const saturation = spread / (1 - Math.abs(2 * lightness - 1));
  const hue = max === x ? ((y - z) / spread) % 6 : max === y ? (z - x) / spread + 2 : (x - y) / spread + 4;
  return [(hue * 60 + 360) % 360, saturation, lightness];
}

function toRgb(hue: number, saturation: number, lightness: number): Rgb {
  const chroma = (1 - Math.abs(2 * lightness - 1)) * saturation;
  const step = chroma * (1 - Math.abs(((hue / 60) % 2) - 1));
  const base = lightness - chroma / 2;
  const [x, y, z] = hue < 60 ? [chroma, step, 0] : hue < 120 ? [step, chroma, 0] : hue < 180 ? [0, chroma, step]
    : hue < 240 ? [0, step, chroma] : hue < 300 ? [step, 0, chroma] : [chroma, 0, step];
  return [Math.round((x + base) * 255), Math.round((y + base) * 255), Math.round((z + base) * 255)];
}

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

// La pochette donne une teinte ; trop terne ou trop sombre, elle est ravivée pour que le verre ait de quoi montrer.
function blobsOf(cover: string | undefined): readonly Rgb[] {
  const parts = cover?.match(/\d+/g)?.map(Number);
  if (!parts || parts.length < 3) return DEFAULT_BLOBS;
  const [hue, saturation, lightness] = toHsl([parts[0], parts[1], parts[2]]);
  if (saturation < 0.12) return DEFAULT_BLOBS;
  return VARIANTS.map(([turn, vivid, bright]) => toRgb((hue + turn + 360) % 360, clamp(Math.max(saturation, 0.55) * vivid, 0, 1), clamp(clamp(lightness, 0.42, 0.6) * bright, 0.25, 0.7)));
}

export function GlassBackdrop() {
  const track = useStore(state => state.playing);
  const cover = useCoverTint(track?.found ? track.picture : undefined);
  const style = Object.fromEntries(blobsOf(cover).map((blob, index) => [`--blob-${index + 1}`, blob.join(", ")])) as CSSProperties;
  return <div className="glass-backdrop" aria-hidden="true" style={style} />;
}
