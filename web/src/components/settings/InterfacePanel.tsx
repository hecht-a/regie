import { useStore, type IconStroke } from "../../store";
import type { MacroShape } from "../../types";
import { setIconStroke } from "../../ui";
import { Glyph } from "../Glyph";
import { MacroFace } from "../MacroButton";

// Réglages d'apparence, retenus par appareil : un téléphone et une tablette n'ont pas les
// mêmes besoins.

const STROKES: readonly (readonly [stroke: IconStroke, caption: string])[] = [
  ["thin", "Fin"],
  ["normal", "Normal"],
  ["bold", "Appuyé"],
];

// De quoi juger du trait : des boutons éteints, allumés et sans état.
const SAMPLES: readonly (MacroShape & { on?: boolean })[] = [
  { label: "Micro", mode: "toggle", icon: "icon:mic", color: "red", on: true },
  { label: "Casque", mode: "toggle", icon: "icon:headphones", color: "blue" },
  { label: "Musique", mode: "pulse", icon: "icon:music", color: "green" },
  { label: "Jeu", mode: "pulse", icon: "icon:gamepad" },
];

export function InterfacePanel() {
  const stroke = useStore(state => state.iconStroke);
  return (
    <div className="interface-panel">
      <p className="settings-hint">Ces réglages valent pour cet appareil seulement.</p>
      <div className="field">
        <span id="icon-stroke-caption">Épaisseur du trait des icônes</span>
        <div id="icon-strokes" className="stroke-choices" role="radiogroup" aria-labelledby="icon-stroke-caption">
          {STROKES.map(([id, caption]) => (
            <button key={id} type="button" role="radio" data-stroke={id} aria-checked={id === stroke} onClick={() => setIconStroke(id)}>
              <Glyph name="headphones" />
              {caption}
            </button>
          ))}
        </div>
      </div>
      <div className="field">
        <span>Aperçu</span>
        <div className="macro-list macro-preview stroke-preview" aria-hidden="true" inert>
          {SAMPLES.map(({ on, ...sample }) => (
            <MacroFace key={sample.label} macro={sample} active={on} aria-pressed={sample.mode === "toggle" ? Boolean(on) : undefined} />
          ))}
        </div>
      </div>
      <p className="settings-hint">Plus le trait est épais, mieux une icône se lit de loin ; trop épais, les petites se bouchent. Un émoji choisi à la place d'une icône ne change pas.</p>
    </div>
  );
}
