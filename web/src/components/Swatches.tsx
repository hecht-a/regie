import { useEffect, useRef, useState } from "react";
import { COLOR_NAMES, COLORS, colorProps, CUSTOM_COLOR } from "../lib/color";

const CUSTOM_COLOR_DEFAULT = "#4c9aff";   // proposée à la première ouverture du sélecteur
const COLOR_SETTLE_MS = 1000;             // après un choix, le temps que le serveur le renvoie

interface Props {
  id: string;
  label: string;
  value: string;
  palette?: string;   // palette de la page du bouton : les pastilles en prennent les teintes
  // sliding : le sélecteur de couleur est encore ouvert, d'autres teintes vont suivre.
  onPick: (color: string, sliding: boolean) => void;
}

// Pastilles de couleur : « aucune », la palette, puis une couleur libre par le sélecteur
// de couleur de l'appareil.
export function Swatches({ id, label, value, palette, onPick }: Props) {
  // Pendant qu'on choisit, le sélecteur garde la main : la valeur reçue a un temps de
  // retard, et s'y recaler ferait sauter la teinte sous le doigt.
  const [picking, setPicking] = useState<string | null>(null);
  const settle = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(settle.current), []);

  const isCustom = CUSTOM_COLOR.test(value);
  const custom = picking ?? (isCustom ? value : "");

  return (
    <div id={id} className="swatches" role="group" aria-label={label} data-palette={palette}>
      {["", ...COLORS].map(color => (
        <button
          key={color}
          type="button"
          className="swatch"
          data-value={color}
          aria-label={color ? COLOR_NAMES[color] : "Aucune couleur"}
          aria-pressed={value === color}
          {...colorProps(color)}
          onClick={() => {
            clearTimeout(settle.current);
            setPicking(null);
            onPick(color, false);
          }}
        />
      ))}
      <label className="swatch swatch-custom" data-selected={isCustom} {...colorProps(custom)}>
        <input
          type="color"
          aria-label="Autre couleur"
          value={custom || CUSTOM_COLOR_DEFAULT}
          onChange={event => {
            const color = event.target.value.toLowerCase();
            clearTimeout(settle.current);
            settle.current = setTimeout(() => setPicking(null), COLOR_SETTLE_MS);
            setPicking(color);
            onPick(color, true);
          }}
        />
      </label>
    </div>
  );
}
