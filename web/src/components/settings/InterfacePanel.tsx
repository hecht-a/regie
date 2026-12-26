import { BUTTON_SHAPES, BUTTON_STYLES } from "../../lib/look";
import { useStore, type IconStroke } from "../../store";
import type { MacroShape } from "../../types";
import { setIconStroke, setLayoutLock, setPadShape, setPadStyle } from "../../ui";
import { Glyph } from "../Glyph";
import { MacroFace } from "../MacroButton";

// Réglages d'apparence, retenus par appareil : un téléphone et une tablette n'ont pas les
// mêmes besoins.

const STROKES: readonly (readonly [stroke: IconStroke, caption: string])[] = [
  ["thin", "Fin"],
  ["normal", "Normal"],
  ["bold", "Appuyé"],
];

// De quoi juger du trait, du style et de la forme : des boutons éteints, allumés et sans état.
const SAMPLES: readonly (MacroShape & { on?: boolean })[] = [
  { label: "Micro", mode: "toggle", icon: "icon:mic", color: "red", on: true },
  { label: "Casque", mode: "toggle", icon: "icon:headphones", color: "blue" },
  { label: "Musique", mode: "pulse", icon: "icon:music", color: "green" },
  { label: "Jeu", mode: "pulse", icon: "icon:gamepad" },
];

export function InterfacePanel() {
  const stroke = useStore(state => state.iconStroke);
  const padStyle = useStore(state => state.padStyle);
  const padShape = useStore(state => state.padShape);
  const layoutLock = useStore(state => state.layoutLock);
  return (
    <div className="interface-panel">
      <p className="settings-hint">Ces réglages valent pour cet appareil seulement.</p>
      <div className="field">
        <span id="icon-stroke-caption">Épaisseur du trait des icônes</span>
        <div id="icon-strokes" className="look-choices" role="radiogroup" aria-labelledby="icon-stroke-caption">
          {STROKES.map(([id, caption]) => (
            <button key={id} type="button" role="radio" data-stroke={id} aria-checked={id === stroke} onClick={() => setIconStroke(id)}>
              <Glyph name="headphones" />
              {caption}
            </button>
          ))}
        </div>
      </div>
      <div className="field">
        <span id="pad-style-caption">Style des boutons du pavé</span>
        <div id="pad-styles" className="look-choices" role="radiogroup" aria-labelledby="pad-style-caption">
          {BUTTON_STYLES.map(([id, caption]) => (
            <button key={id} type="button" role="radio" data-option={id} aria-checked={id === padStyle} onClick={() => setPadStyle(id)}>
              <span className="look-sample" data-look={id}><Glyph name="mic" /></span>
              {caption}
            </button>
          ))}
        </div>
      </div>
      <div className="field">
        <span id="pad-shape-caption">Forme des boutons du pavé</span>
        <div id="pad-shapes" className="look-choices" role="radiogroup" aria-labelledby="pad-shape-caption">
          {BUTTON_SHAPES.map(([id, caption]) => (
            <button key={id} type="button" role="radio" data-option={id} aria-checked={id === padShape} onClick={() => setPadShape(id)}>
              <span className="look-sample" data-look={id} />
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
      <label className="editor-line switch-line">
        <span className="editor-line-text">
          <b>Verrouiller la disposition</b>
          <small>Retire « Organiser » du pavé et « Réorganiser les voies » : rien ne se déplace par erreur</small>
        </span>
        <input id="layout-lock" type="checkbox" role="switch" checked={layoutLock} onChange={event => setLayoutLock(event.target.checked)} />
      </label>
      <p className="settings-hint">Un bouton peut garder son propre style ou sa propre forme : dans son éditeur, à l'étape « Apparence », sous « Plus d'options ». La palette de couleurs se choisit page par page, sur le pavé, depuis « Organiser ».</p>
      <p className="settings-hint">Plus le trait est épais, mieux une icône se lit de loin ; trop épais, les petites se bouchent. Un émoji choisi à la place d'une icône ne change pas.</p>
    </div>
  );
}
