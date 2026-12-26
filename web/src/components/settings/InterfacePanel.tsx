import { BUTTON_SHAPES, BUTTON_STYLES } from "../../lib/look";
import { canBeShortcut, shortcutMacros, toggledShortcuts } from "../../lib/shortcuts";
import { SHORTCUT_COUNT, useStore, type IconStroke, type Theme, type UiFont } from "../../store";
import type { Macro, MacroShape } from "../../types";
import { setConsoleMacros, setFont, setIconStroke, setLayoutLock, setPadShape, setPadStyle, setRestDelay, setResting, setShortcuts, setTheme } from "../../ui";
import { Glyph } from "../Glyph";
import { MacroFace } from "../MacroButton";

// Réglages d'apparence, retenus par appareil : un téléphone et une tablette n'ont pas les
// mêmes besoins.

const STROKES: readonly (readonly [stroke: IconStroke, caption: string])[] = [
  ["thin", "Fin"],
  ["normal", "Normal"],
  ["bold", "Appuyé"],
];

const THEME_CHOICES: readonly (readonly [theme: Theme, caption: string])[] = [
  ["auto", "Comme l'appareil"],
  ["dark", "Sombre"],
  ["light", "Clair"],
];

const FONT_CHOICES: readonly (readonly [font: UiFont, caption: string])[] = [
  ["regie", "Régie"],
  ["system", "Celle de l'appareil"],
];

// Délais proposés avant l'écran de repos, en minutes ; 0 : jamais.
const REST_DELAYS: readonly (readonly [minutes: number, caption: string])[] = [
  [0, "Jamais"],
  [1, "1 min"],
  [2, "2 min"],
  [5, "5 min"],
  [10, "10 min"],
];

// De quoi juger du trait, du style et de la forme : des boutons éteints, allumés et sans état.
const SAMPLES: readonly (MacroShape & { on?: boolean })[] = [
  { label: "Micro", mode: "toggle", icon: "icon:mic", color: "red", on: true },
  { label: "Casque", mode: "toggle", icon: "icon:headphones", color: "blue" },
  { label: "Musique", mode: "pulse", icon: "icon:music", color: "green" },
  { label: "Jeu", mode: "pulse", icon: "icon:gamepad" },
];

const NO_MACROS: Macro[] = [];

// Les boutons du bandeau du bas : trois au plus, pris parmi ceux du pavé.
function ShortcutChoices() {
  const macros = useStore(state => state.server?.macros) ?? NO_MACROS;
  const chosen = useStore(state => state.shortcuts);
  const shown = shortcutMacros(macros, chosen).map(macro => macro.id);
  const choices = macros.filter(canBeShortcut);
  if (choices.length === 0) return <p className="settings-hint">Aucun bouton pour l'instant : ils se créent dans la rubrique « Macros ».</p>;
  return (
    <div id="shortcut-choices" className="chip-choices" role="group" aria-labelledby="shortcut-caption">
      {choices.map(macro => {
        const on = shown.includes(macro.id);
        return (
          <button key={macro.id} type="button" data-id={macro.id} aria-pressed={on} disabled={!on && shown.length >= SHORTCUT_COUNT} onClick={() => setShortcuts(toggledShortcuts(macros, chosen, macro.id))}>
            {macro.label}
          </button>
        );
      })}
    </div>
  );
}

export function InterfacePanel() {
  const stroke = useStore(state => state.iconStroke);
  const padStyle = useStore(state => state.padStyle);
  const padShape = useStore(state => state.padShape);
  const layoutLock = useStore(state => state.layoutLock);
  const restDelay = useStore(state => state.restDelay);
  const theme = useStore(state => state.theme);
  const font = useStore(state => state.font);
  const consoleMacros = useStore(state => state.consoleMacros);
  return (
    <div className="interface-panel">
      <p className="settings-hint">Ces réglages valent pour cet appareil seulement.</p>
      <div className="field">
        <span id="theme-caption">Thème</span>
        <div id="themes" className="look-choices" role="radiogroup" aria-labelledby="theme-caption">
          {THEME_CHOICES.map(([id, caption]) => (
            <button key={id} type="button" role="radio" data-theme-choice={id} aria-checked={id === theme} onClick={() => setTheme(id)}>{caption}</button>
          ))}
        </div>
      </div>
      <div className="field">
        <span id="font-caption">Police</span>
        <div id="fonts" className="look-choices font-choices" role="radiogroup" aria-labelledby="font-caption">
          {FONT_CHOICES.map(([id, caption]) => (
            <button key={id} type="button" role="radio" data-font-choice={id} aria-checked={id === font} onClick={() => setFont(id)}>
              <span className="font-sample" aria-hidden="true">Aa 17:30</span>
              {caption}
            </button>
          ))}
        </div>
      </div>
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
      <div className="field">
        <span id="shortcut-caption">Boutons du bandeau du bas, sur tablette ({SHORTCUT_COUNT} au plus)</span>
        <ShortcutChoices />
      </div>
      <label className="editor-line switch-line">
        <span className="editor-line-text">
          <b>Colonne de boutons dans la console</b>
          <small>Sur tablette, tous les boutons à droite des voies, en plus du bandeau ; les voies ont alors moins de place</small>
        </span>
        <input id="console-macros" type="checkbox" role="switch" checked={consoleMacros} onChange={event => setConsoleMacros(event.target.checked)} />
      </label>
      <label className="editor-line switch-line">
        <span className="editor-line-text">
          <b>Verrouiller la disposition</b>
          <small>Retire « Organiser » du pavé et « Réorganiser les voies » : rien ne se déplace par erreur</small>
        </span>
        <input id="layout-lock" type="checkbox" role="switch" checked={layoutLock} onChange={event => setLayoutLock(event.target.checked)} />
      </label>
      <div className="field">
        <span id="rest-delay-caption">Écran de repos, sans appui depuis</span>
        <div id="rest-delays" className="look-choices rest-delays" role="radiogroup" aria-labelledby="rest-delay-caption">
          {REST_DELAYS.map(([minutes, caption]) => (
            <button key={minutes} type="button" role="radio" data-minutes={minutes} aria-checked={minutes === restDelay} onClick={() => setRestDelay(minutes)}>{caption}</button>
          ))}
          <button type="button" id="rest-now" className="rest-now" onClick={() => setResting(true)}>Afficher maintenant</button>
        </div>
      </div>
      <p className="settings-hint">L'écran de repos s'assombrit et montre l'heure et le morceau en cours ; un appui le referme. Il ne peut pas empêcher la tablette de se mettre en veille : pour qu'il reste affiché, règle son verrouillage automatique sur « Jamais ». Un bouton du pavé peut aussi l'afficher (action « Écran de repos »).</p>
      <p className="settings-hint">Un bouton peut garder son propre style ou sa propre forme : dans son éditeur, à l'étape « Apparence », sous « Plus d'options ». La palette de couleurs se choisit page par page, sur le pavé, depuis « Organiser ».</p>
      <p className="settings-hint">Plus le trait est épais, mieux une icône se lit de loin ; trop épais, les petites se bouchent. Un émoji choisi à la place d'une icône ne change pas.</p>
    </div>
  );
}
