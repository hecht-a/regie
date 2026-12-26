import type { ButtonShape, ButtonStyle, PadPalette } from "../types";

// L'apparence des boutons du pavé : leur style, leur forme, et la palette d'une page.
// Ce sont des listes fermées, les mêmes que celles du serveur.

type Choices<T extends string> = readonly (readonly [value: T, caption: string])[];

export const BUTTON_STYLES: Choices<Exclude<ButtonStyle, "">> = [
  ["solid", "Plein"],
  ["outline", "Contour"],
  ["subtle", "Discret"],
  ["tinted", "Teinté"],
];
export const BUTTON_SHAPES: Choices<Exclude<ButtonShape, "">> = [
  ["rounded", "Coins doux"],
  ["square", "Angles vifs"],
  ["pill", "Gélule"],
];

export type PadStyle = (typeof BUTTON_STYLES)[number][0];
export type PadShape = (typeof BUTTON_SHAPES)[number][0];
export const DEFAULT_PAD_STYLE: PadStyle = "solid";
// Sur tablette, un appareil qui n'a rien choisi prend le style teinté de la nouvelle interface.
export const TABLET_PAD_STYLE: PadStyle = "tinted";
export const DEFAULT_PAD_SHAPE: PadShape = "rounded";

const captionOf = <T extends string>(choices: Choices<T>, value: T) => choices.find(([key]) => key === value)?.[1] ?? "";
export const styleCaption = (style: PadStyle) => captionOf(BUTTON_STYLES, style);
export const shapeCaption = (shape: PadShape) => captionOf(BUTTON_SHAPES, shape);

// Les palettes d'une page : huit teintes aux mêmes emplacements que les couleurs d'origine,
// si bien qu'un bouton « rouge » prend la première teinte de la palette de sa page.
export const PALETTES: readonly (readonly [palette: PadPalette, name: string, hint: string])[] = [
  ["", "Régie", "Les couleurs d'origine, franches"],
  ["pastel", "Pastel", "Les mêmes teintes, adoucies"],
  ["mist", "Brume", "Des teintes sourdes, qui laissent la place aux icônes"],
  ["ocean", "Océan", "Un camaïeu froid : bleus, turquoises, verts d'eau"],
  ["ember", "Braise", "Un camaïeu chaud : rouges, orangés, ambres"],
  ["slate", "Ardoise", "Du gris-bleu ; le rouge et le bleu gardés pour ce qui compte"],
];
export const paletteName = (palette: string | undefined) => PALETTES.find(([key]) => key === (palette ?? ""))?.[1] ?? "Régie";
