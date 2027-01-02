import { memo, useEffect, useRef, useState, type ButtonHTMLAttributes } from "react";
import { useInk } from "../hooks/useInk";
import { usePagePalette } from "../hooks/usePagePalette";
import { useSecondTap } from "../hooks/useSecondTap";
import { colorProps } from "../lib/color";
import { folderCount } from "../lib/folders";
import { isDrawable } from "../lib/icons";
import { DEFAULT_PAD_SHAPE, DEFAULT_PAD_STYLE } from "../lib/look";
import { macroImageUrl } from "../lib/image";
import { appIconUrl, holdMacro, MEDIA_KEYS, pulseMacro, releaseMacro, switchMacro, triggerLongPress } from "../macros";
import { useStore } from "../store";
import type { Macro, MacroShape } from "../types";
import { setResting, showToast, toggleFolder } from "../ui";
import { glassHost, Lens, useGlassSkin } from "./Lens";
import { ActiveLight } from "./ActiveLight";
import { Glyph, IconMark } from "./Glyph";
import { FaderCell, ValueCell } from "./LiveCells";
import { ChoiceTile, MixerTile, MuteLive, SceneCell } from "./LivingTiles";
import { StripTile } from "./StripTile";

const MACRO_FLASH_MS = 250;   // retour visuel d'un bouton à impulsion
const MACRO_LONG_WORD = 11;   // au-delà, un mot ne tient plus dans une case étroite de la colonne
const LONG_PRESS_MS = 550;    // doigt posé au moins ce temps : c'est un appui long

// Icône d'une application du PC. Application retirée du PC : pas d'icône, le libellé suffit.
export function AppIcon({ id }: { id: string }) {
  const [missing, setMissing] = useState(false);
  if (missing) return null;
  return <img className="app-icon" alt="" loading="lazy" draggable={false} src={appIconUrl(id)} onError={() => setMissing(true)} />;
}

// L'icône d'un bouton : celle qu'on lui a choisie, sinon celle de son action (l'application
// à ouvrir, la touche multimédia). Un bouton qui s'allume la montre en trait au repos et
// pleine une fois allumé, ou en change si une icône lui a été choisie pour cet état.
export function MacroIcon({ macro, active }: { macro: MacroShape; active?: boolean }) {
  // Une image envoyée par l'utilisateur passe avant tout le reste.
  if (macro.image) return <img key={macro.image} className="macro-image" alt="" draggable={false} src={macroImageUrl(macro.image)} />;
  const lights = macro.mode !== "pulse";
  const icon = active && isDrawable(macro.iconOn) ? macro.iconOn : macro.icon;
  if (isDrawable(icon)) return <IconMark value={icon} outline={lights && !active} />;
  if (macro.kind === "app" && macro.app) return <AppIcon key={macro.app} id={macro.app} />;
  if (macro.kind === "media" && macro.media) return <Glyph name={MEDIA_KEYS[macro.media].icon} />;
  if (macro.kind === "folder") return <Glyph name="folder" />;
  if (macro.kind === "rest") return <Glyph name="moon" />;
  // Un bouton qui ne fait qu'allumer montre l'ampoule pleine, celui qui éteint l'ampoule en trait.
  if (macro.kind === "light") return <IconMark value="icon:bulb" outline={macro.lightMode ? macro.lightMode === "off" : !active} />;
  if (macro.kind === "glow") return <Glyph name="lamp" />;
  if (macro.kind === "dim") return <IconMark value="icon:sun" outline={macro.shift === "darker" || macro.shift === "cooler"} />;
  if (macro.kind === "effect") return <IconMark value="icon:flame" outline={!active} />;
  if (macro.kind === "flash") return <Glyph name="zap" />;
  if (macro.kind === "mixer") return <Glyph name="sliders" />;
  if (macro.kind === "choice") return <Glyph name="headphones" />;
  return "";
}

interface FaceProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  macro: MacroShape;
  label?: string;     // texte affiché à la place du libellé (demande de confirmation)
  active?: boolean;   // allumé ou tenu : le bouton prend sa couleur « allumé », s'il en a une
}

// Un bouton sans icône ne peut pas n'afficher que son icône : il garde son libellé.
function hasIcon(macro: MacroShape) {
  return Boolean(macro.image) || isDrawable(macro.icon) || (macro.kind === "app" && Boolean(macro.app)) || (macro.kind === "media" && Boolean(macro.media)) || macro.kind === "folder" || macro.kind === "rest" || macro.kind === "light" || macro.kind === "glow" || macro.kind === "dim" || macro.kind === "effect" || macro.kind === "flash" || macro.kind === "mixer" || macro.kind === "choice";
}

// L'affichage qu'un bouton peut tenir : sans icône, pas d'icône seule ; et seule une
// coupure de voies a un état à écrire « en direct ».
function displayOf(macro: MacroShape) {
  if (macro.display === "icon" && !hasIcon(macro)) return "";
  if (macro.display === "live" && macro.kind !== "mute") return "";
  return macro.display ?? "";
}

// L'apparence d'un bouton macro : icône, libellé, couleur et encre assortie.
export function MacroFace({ macro, label, active, ...attributes }: FaceProps) {
  const color = active && macro.colorOn ? macro.colorOn : macro.color;
  const palette = usePagePalette(macro.page);
  const ref = useInk<HTMLButtonElement>(color, palette);
  // Le style et la forme du bouton, ou ceux du pavé ; ceux d'origine ne se notent pas.
  const style = useStore(state => macro.style || state.padStyle);
  const shape = useStore(state => macro.shape || state.padShape);
  const display = displayOf(macro);
  const glass = useGlassSkin();
  // Un titre de zone n'agit pas : il a l'allure d'un bouton plat, sans être pressable.
  if (macro.kind === "label") {
    return (
      <button ref={ref} type="button" className="toggle macro macro-title" data-size={macro.size || undefined} data-palette={palette} tabIndex={-1} aria-disabled="true" {...colorProps(color)} {...attributes}>
        <span className="macro-icon"><MacroIcon macro={macro} /></span>
        <span className="macro-label">{macro.label}</span>
      </button>
    );
  }
  return (
    <button
      ref={ref}
      type="button"
      className="toggle macro"
      data-mode={macro.mode}
      data-wide={Boolean(macro.wide)}
      data-display={display || undefined}
      data-size={macro.size || undefined}
      data-style={style === DEFAULT_PAD_STYLE ? undefined : style}
      data-shape={shape === DEFAULT_PAD_SHAPE ? undefined : shape}
      data-palette={palette}
      data-long-press={macro.longPress ? "true" : undefined}
      // Un dossier a l'allure d'une pile, et dit combien de boutons il range.
      data-folder={macro.kind === "folder" ? "true" : undefined}
      data-count={macro.kind === "folder" ? folderCount(macro.items?.length ?? 0) : undefined}
      // Sans libellé à l'écran, le bouton garde son nom pour qui ne le voit pas.
      aria-label={display === "icon" ? macro.label : undefined}
      // Un mot trop long pour une case étroite s'écrit plus petit plutôt que d'être coupé.
      data-long={macro.label.split(/\s+/).some(word => word.length > MACRO_LONG_WORD)}
      {...colorProps(color)}
      {...glassHost(glass)}
      {...attributes}
    >
      <Lens material={color || active ? "tinted" : "clear"} />
      <span className="macro-icon"><MacroIcon macro={macro} active={active} /></span>
      <span className="macro-label">{label ?? macro.label}</span>
      {display === "live" && <MuteLive macro={macro} />}
      {active && <ActiveLight />}
    </button>
  );
}

// `tile` : la case est sur la grille du pavé, où une tuile de voie a la place de son fader
// vertical ; ailleurs (liste, dossier déplié) elle se réduit à un curseur.
export const MacroButton = memo(function MacroButton({ macro, tile }: { macro: Macro; tile?: boolean }) {
  const [armed, confirm] = useSecondTap();
  const [flash, setFlash] = useState(false);
  const [held, setHeld] = useState(false);
  // Un bouton qui quitte l'écran ne reste pas enfoncé.
  useEffect(() => () => releaseMacro(macro.id), [macro.id]);
  // Appui long : le doigt posé assez longtemps déclenche l'autre bouton, et l'appui
  // ordinaire qui suit le relâchement est ignoré.
  const longTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const longFired = useRef(false);
  useEffect(() => () => clearTimeout(longTimer.current), []);
  const unfolded = useStore(state => state.openFolders.includes(macro.id));

  if (macro.kind === "label") return <MacroFace macro={macro} />;
  if (macro.kind === "value") return macro.value === "scene" ? <SceneCell macro={macro} /> : <ValueCell macro={macro} />;
  if (macro.kind === "mixer") return <MixerTile macro={macro} />;
  if (macro.kind === "choice") return <ChoiceTile macro={macro} />;
  if (macro.kind === "fader") return <FaderCell macro={macro} />;
  if (macro.kind === "strip") return tile ? <StripTile macro={macro} /> : <FaderCell macro={macro} />;
  // Un dossier n'agit pas sur le PC : il ouvre le cadre de ses boutons, et le replie.
  if (macro.kind === "folder") return <MacroFace macro={macro} aria-expanded={unfolded} onClick={() => toggleFolder(macro.id)} />;

  // L'écran de repos non plus : il s'affiche sur cet appareil.
  if (macro.kind === "rest") return <MacroFace macro={macro} data-rest="true" onClick={() => setResting(true)} />;

  if (macro.mode === "hold") {
    const release = () => releaseMacro(macro.id);
    return (
      <MacroFace
        macro={macro}
        active={macro.on || held}
        data-held={held}
        aria-pressed={macro.on}
        onPointerDown={event => {
          if (event.button !== 0) return;
          event.currentTarget.setPointerCapture(event.pointerId);
          setHeld(true);
          holdMacro(macro.id, () => setHeld(false));
        }}
        onPointerUp={release}
        onPointerCancel={release}
        onLostPointerCapture={release}
        onContextMenu={event => event.preventDefault()}   // l'appui long ne doit pas ouvrir de menu
      />
    );
  }

  const startLongPress = () => {
    longFired.current = false;
    if (!macro.longPress) return;
    longTimer.current = setTimeout(() => {
      longFired.current = true;
      const label = triggerLongPress(macro);
      if (label) showToast(`Appui long : ${label}`);
    }, LONG_PRESS_MS);
  };
  const endLongPress = () => clearTimeout(longTimer.current);
  const trigger = () => {
    if (longFired.current) {
      longFired.current = false;
      return;
    }
    if (macro.confirm && !confirm()) return;
    if (macro.mode === "toggle") {
      switchMacro(macro);
      return;
    }
    setFlash(true);
    setTimeout(() => setFlash(false), MACRO_FLASH_MS);
    pulseMacro(macro.id);
  };
  return (
    <MacroFace
      macro={macro}
      active={macro.mode === "toggle" && macro.on}
      label={armed ? "Confirmer ?" : undefined}
      data-armed={armed}
      data-flash={flash}
      aria-pressed={macro.mode === "toggle" ? macro.on : undefined}
      onClick={trigger}
      onPointerDown={startLongPress}
      onPointerUp={endLongPress}
      onPointerLeave={endLongPress}
      onPointerCancel={endLongPress}
      // L'appui long ne doit pas ouvrir le menu du navigateur.
      onContextMenu={macro.longPress ? event => event.preventDefault() : undefined}
    />
  );
});
