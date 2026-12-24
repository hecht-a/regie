import type { CSSProperties } from "react";

export const COLORS = ["red", "orange", "yellow", "green", "teal", "blue", "purple", "pink"] as const;
export const COLOR_NAMES: Record<string, string> = {
  red: "Rouge", orange: "Orange", yellow: "Jaune", green: "Vert",
  teal: "Turquoise", blue: "Bleu", purple: "Violet", pink: "Rose",
};
export const CUSTOM_COLOR = /^#[0-9a-f]{6}$/;

// Teinte donnée, dans la vue des liens, à une entrée qui n'a pas de couleur choisie :
// chaque ruban doit se distinguer des autres.
const FALLBACK_COLORS = ["orange", "yellow", "pink", "purple", "red", "blue", "teal", "green"];
export const stripColor = (color: string | undefined, index: number) => color || FALLBACK_COLORS[index % FALLBACK_COLORS.length];

const INK_LUMINANCE = 0.179;   // au-dessus, une teinte est assez claire pour porter un texte sombre

export interface ColorProps {
  "data-color"?: string;
  style?: CSSProperties;
}

// Attributs qui colorent un élément : les styles lisent data-color. Une couleur est un
// nom de la palette, ou une couleur libre en #rrggbb : celle-ci est alors posée en style,
// là où la palette passe par la feuille de style.
export function colorProps(color: string | undefined): ColorProps {
  if (!color) return {};
  if (!CUSTOM_COLOR.test(color)) return { "data-color": color };
  const value = parseInt(color.slice(1), 16);
  return {
    "data-color": "custom",
    style: { "--channel-rgb": `${value >> 16} ${(value >> 8) & 255} ${value & 255}` } as CSSProperties,
  };
}

// Encre lisible sur la couleur d'un élément : sombre sur une teinte claire, blanche sinon
// (luminance relative du WCAG). Vide si l'élément n'a pas de couleur. L'élément doit être
// dans la page : la teinte de la palette vient de la feuille de style.
export function inkFor(element: Element): "dark" | "light" | "" {
  const channels = getComputedStyle(element).getPropertyValue("--channel-rgb").trim().split(/\s+/).map(Number);
  if (channels.length !== 3 || channels.some(Number.isNaN)) return "";
  const [red, green, blue] = channels.map(value => {
    const share = value / 255;
    return share <= 0.03928 ? share / 12.92 : ((share + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue > INK_LUMINANCE ? "dark" : "light";
}
