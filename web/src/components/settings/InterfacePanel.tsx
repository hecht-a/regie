import { BUTTON_SHAPES, BUTTON_STYLES } from "../../lib/look";
import { canBeShortcut, shortcutSlots, toggledShortcuts } from "../../lib/shortcuts";
import { wakeLockAvailable } from "../../hooks/useWakeLock";
import { SHORTCUT_COUNTS, useStore, type IconStroke, type RestExit, type Skin, type Theme, type UiFont } from "../../store";
import type { Macro, MacroShape } from "../../types";
import { sweep } from "../../lib/transition";
import { setAnimations, setAwake, setConsoleMacros, setFont, setIconStroke, setLayoutLock, setPadShape, setPadStyle, setRestAurora, setRestDelay, setRestExit, setResting, setShortcutCount, setShortcuts, setSkin, setStripPlayer, setTheme } from "../../ui";
import { SwitchLine } from "../Controls";
import { Glyph } from "../Glyph";
import { MacroFace } from "../MacroButton";

// Réglages d'apparence, retenus par appareil : un téléphone et une tablette n'ont pas les
// mêmes besoins.

const STROKES: readonly (readonly [stroke: IconStroke, caption: string])[] = [
  ["thin", "Fin"],
  ["normal", "Normal"],
  ["bold", "Appuyé"],
];

const SKIN_CHOICES: readonly (readonly [skin: Skin, caption: string, detail: string])[] = [
  ["regie", "Régie", "L'habillage d'origine"],
  ["glass", "Verre", "Panneaux translucides sur les couleurs de la pochette"],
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

const REST_EXITS: readonly (readonly [exit: RestExit, caption: string])[] = [
  ["swipe", "Un glissé vers le haut"],
  ["tap", "Un simple appui"],
];

// Les raccourcis du bandeau du bas, pris parmi les boutons du pavé.
function ShortcutChoices() {
  const macros = useStore(state => state.server?.macros) ?? NO_MACROS;
  const chosen = useStore(state => state.shortcuts);
  const count = useStore(state => state.shortcutCount);
  const shown = shortcutSlots(macros, chosen, count).map(macro => macro.id);
  const choices = macros.filter(canBeShortcut);
  if (choices.length === 0) return <p className="settings-hint">Aucun bouton pour l'instant : ils se créent dans la rubrique « Macros ».</p>;
  return (
    <div id="shortcut-choices" className="chip-choices" role="group" aria-labelledby="shortcut-caption">
      {choices.map(macro => {
        const on = shown.includes(macro.id);
        return (
          <button key={macro.id} type="button" data-id={macro.id} aria-pressed={on} disabled={!on && shown.length >= count} onClick={() => setShortcuts(toggledShortcuts(macros, chosen, macro.id, count))}>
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
  const shortcutCount = useStore(state => state.shortcutCount);
  const stripPlayer = useStore(state => state.stripPlayer);
  const restExit = useStore(state => state.restExit);
  const animations = useStore(state => state.animations);
  const skin = useStore(state => state.skin);
  const restAurora = useStore(state => state.restAurora);
  const awake = useStore(state => state.awake);
  const canStayAwake = wakeLockAvailable();
  return (
    <div className="interface-panel">
      <p className="settings-hint">Ces réglages valent pour cet appareil seulement.</p>
      <div className="field">
        <span id="skin-caption">Habillage</span>
        <div id="skins" className="look-choices skin-choices" role="radiogroup" aria-labelledby="skin-caption">
          {SKIN_CHOICES.map(([id, caption, detail]) => (
            <button key={id} type="button" role="radio" data-skin-choice={id} aria-checked={id === skin} onClick={event => sweep(() => setSkin(id), event.currentTarget)}>
              <b>{caption}</b>
              <small>{detail}</small>
            </button>
          ))}
        </div>
      </div>
      <div className="field">
        <span id="theme-caption">Thème</span>
        <div id="themes" className="look-choices" role="radiogroup" aria-labelledby="theme-caption">
          {THEME_CHOICES.map(([id, caption]) => (
            <button key={id} type="button" role="radio" data-theme-choice={id} aria-checked={id === theme} onClick={event => sweep(() => setTheme(id), event.currentTarget)}>{caption}</button>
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
      <SwitchLine id="animations" title="Animations" detail="Étincelles au toucher, lumière autour des boutons allumés, chiffres et titres animés, réglages élastiques" checked={animations} onChange={setAnimations} />
      <SwitchLine id="strip-player" title="Morceau en cours dans le bandeau du bas" detail="Sur tablette ; sans lui, le bandeau ne garde que les raccourcis" checked={stripPlayer} onChange={setStripPlayer} />
      <div className="field">
        <span id="shortcut-count-caption">Raccourcis du bandeau</span>
        <div id="shortcut-counts" className="look-choices" role="radiogroup" aria-labelledby="shortcut-count-caption">
          {SHORTCUT_COUNTS.map(count => (
            <button key={count} type="button" role="radio" data-count={count} aria-checked={count === shortcutCount} onClick={() => setShortcutCount(count)}>{count}</button>
          ))}
        </div>
      </div>
      <div className="field">
        <span id="shortcut-caption">Boutons en raccourci ({shortcutCount} au plus)</span>
        <ShortcutChoices />
      </div>
      <p className="settings-hint">Les raccourcis se choisissent aussi sur le pavé : pendant « Organiser », glisse un bouton sur un emplacement du bandeau, ou un raccourci hors du bandeau pour le retirer. Ils sont repris sur l'écran de repos. Au-delà de trois, ils rapetissent.</p>
      <SwitchLine id="console-macros" title="Colonne de boutons dans la console" detail="Sur tablette, tous les boutons à droite des voies, en plus du bandeau ; les voies ont alors moins de place" checked={consoleMacros} onChange={setConsoleMacros} />
      <SwitchLine id="layout-lock" title="Verrouiller la disposition" detail="Retire « Organiser » du pavé et « Réorganiser les voies » : rien ne se déplace par erreur" checked={layoutLock} onChange={setLayoutLock} />
      <div className="field">
        <span id="rest-delay-caption">Écran de repos, sans appui depuis</span>
        <div id="rest-delays" className="look-choices rest-delays" role="radiogroup" aria-labelledby="rest-delay-caption">
          {REST_DELAYS.map(([minutes, caption]) => (
            <button key={minutes} type="button" role="radio" data-minutes={minutes} aria-checked={minutes === restDelay} onClick={() => setRestDelay(minutes)}>{caption}</button>
          ))}
          <button type="button" id="rest-now" className="rest-now" onClick={() => setResting(true)}>Afficher maintenant</button>
        </div>
      </div>
      <div className="field">
        <span id="rest-exit-caption">Quitter l'écran de repos</span>
        <div id="rest-exits" className="look-choices rest-exits" role="radiogroup" aria-labelledby="rest-exit-caption">
          {REST_EXITS.map(([exit, caption]) => (
            <button key={exit} type="button" role="radio" data-exit={exit} aria-checked={exit === restExit} onClick={() => setRestExit(exit)}>{caption}</button>
          ))}
        </div>
      </div>
      <SwitchLine
        id="keep-awake"
        title="Garder l'écran allumé"
        detail={canStayAwake
          ? "Tant que Régie est affichée, cet appareil ne se met pas en veille (iPad et iPhone : à partir d'iOS 18.4)"
          : "Demande une page sécurisée : voir « Connexion sécurisée » dans les réglages de Régie (la roue)"}
        checked={awake && canStayAwake}
        disabled={!canStayAwake}
        onChange={setAwake}
      />
      <SwitchLine id="rest-aurora" title="Fond animé de l'écran de repos" detail="Une aurore à la teinte de la pochette, qui s'avive avec le son ; elle suit le réglage « Animations »" checked={restAurora} disabled={!animations} onChange={setRestAurora} />
      <p className="settings-hint">L'écran de repos s'assombrit et montre l'heure, le morceau en cours et les raccourcis du bandeau, qui agissent sans le quitter. Un glissé vers le haut le referme : un appui égaré n'y fait rien. Pour qu'il reste affiché, allume « Garder l'écran allumé » ci-dessus, ou règle le verrouillage automatique de la tablette sur « Jamais ». Un bouton du pavé peut aussi l'afficher (action « Écran de repos »).</p>
      <p className="settings-hint">Un bouton peut garder son propre style ou sa propre forme : dans son éditeur, à l'étape « Apparence », sous « Plus d'options ». La palette de couleurs se choisit page par page, sur le pavé, depuis « Organiser ».</p>
      <p className="settings-hint">Plus le trait est épais, mieux une icône se lit de loin ; trop épais, les petites se bouchent. Un émoji choisi à la place d'une icône ne change pas.</p>
    </div>
  );
}
