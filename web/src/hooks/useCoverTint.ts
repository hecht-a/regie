import { useEffect, useState } from "react";

// La teinte dominante de la pochette du morceau en cours, pour en habiller la case et
// l'écran de repos. La vignette vient du PC, de la même adresse que la page : la page a
// donc le droit d'en lire les points.

const SIDE = 24;            // la vignette est réduite à ce côté avant d'être lue
const HUES = 12;            // familles de teintes entre lesquelles on départage
const GREY_WEIGHT = 0.04;   // poids d'un point sans couleur : il ne compte que faute de mieux
const KEPT = 24;            // teintes gardées en mémoire, par empreinte de vignette

const tints = new Map<string, string | null>();

const hueOf = (red: number, green: number, blue: number) => {
  const high = Math.max(red, green, blue);
  const span = high - Math.min(red, green, blue);
  if (span === 0) return 0;
  const sixth = high === red ? ((green - blue) / span) % 6 : high === green ? (blue - red) / span + 2 : (red - green) / span + 4;
  return ((sixth * 60) + 360) % 360;
};

async function readTint(url: string): Promise<string | null> {
  const picture = new Image();
  picture.src = url;
  try {
    await picture.decode();
  } catch {
    return null;   // vignette illisible : la case garde sa couleur
  }
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = SIDE;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) return null;
  context.drawImage(picture, 0, 0, SIDE, SIDE);
  const points = context.getImageData(0, 0, SIDE, SIDE).data;
  // Chaque point vote pour sa famille de teintes, d'autant plus fort que sa couleur est
  // vive : le noir, le blanc et les gris d'une pochette ne l'emportent pas sur sa couleur.
  const families = Array.from({ length: HUES }, () => ({ weight: 0, red: 0, green: 0, blue: 0 }));
  for (let at = 0; at < points.length; at += 4) {
    const [red, green, blue, alpha] = [points[at]!, points[at + 1]!, points[at + 2]!, points[at + 3]!];
    const vivid = (Math.max(red, green, blue) - Math.min(red, green, blue)) / 255;
    const weight = (alpha / 255) * (vivid + GREY_WEIGHT);
    const family = families[Math.floor(hueOf(red, green, blue) / (360 / HUES)) % HUES]!;
    family.weight += weight;
    family.red += red * weight;
    family.green += green * weight;
    family.blue += blue * weight;
  }
  const winner = families.reduce((best, family) => (family.weight > best.weight ? family : best));
  if (winner.weight === 0) return null;
  const mean = (sum: number) => Math.round(sum / winner.weight);
  return `rgb(${mean(winner.red)} ${mean(winner.green)} ${mean(winner.blue)})`;
}

// `picture` est l'empreinte de la vignette ; rien tant qu'elle n'a pas été lue, ou sans vignette.
export function useCoverTint(picture: string | undefined): string | undefined {
  const [, redraw] = useState(0);
  useEffect(() => {
    if (!picture || tints.has(picture)) return;
    let shown = true;
    readTint(`/api/nowplaying/picture?v=${picture}`).then(tint => {
      if (tints.size >= KEPT) tints.clear();
      tints.set(picture, tint);
      if (shown) redraw(count => count + 1);
    });
    return () => { shown = false; };
  }, [picture]);
  return (picture && tints.get(picture)) || undefined;
}
