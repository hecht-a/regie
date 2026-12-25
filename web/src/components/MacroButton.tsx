import { memo, useEffect, useState, type ButtonHTMLAttributes } from "react";
import { useInk } from "../hooks/useInk";
import { useSecondTap } from "../hooks/useSecondTap";
import { colorProps } from "../lib/color";
import { appIconUrl, holdMacro, MEDIA_KEYS, pulseMacro, releaseMacro, switchMacro } from "../macros";
import type { Macro, MacroShape } from "../types";

const MACRO_FLASH_MS = 250;   // retour visuel d'un bouton à impulsion
const MACRO_LONG_WORD = 11;   // au-delà, un mot ne tient plus dans une case étroite de la colonne

// Icône d'une application du PC. Application retirée du PC : pas d'icône, le libellé suffit.
export function AppIcon({ id }: { id: string }) {
  const [missing, setMissing] = useState(false);
  if (missing) return null;
  return <img className="app-icon" alt="" loading="lazy" draggable={false} src={appIconUrl(id)} onError={() => setMissing(true)} />;
}

// Un bouton qui ouvre une application porte l'icône de celle-ci, et une touche multimédia
// son symbole, sauf émoji choisi.
export function MacroIcon({ macro }: { macro: MacroShape }) {
  if (macro.icon) return macro.icon;
  if (macro.kind === "app" && macro.app) return <AppIcon key={macro.app} id={macro.app} />;
  if (macro.kind === "media" && macro.media) return MEDIA_KEYS[macro.media].icon;
  return "";
}

interface FaceProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  macro: MacroShape;
  label?: string;     // texte affiché à la place du libellé (demande de confirmation)
  active?: boolean;   // allumé ou tenu : le bouton prend sa couleur « allumé », s'il en a une
}

// Un bouton sans icône ne peut pas n'afficher que son icône : il garde son libellé.
function hasIcon(macro: MacroShape) {
  return Boolean(macro.icon) || (macro.kind === "app" && Boolean(macro.app)) || (macro.kind === "media" && Boolean(macro.media));
}

// L'apparence d'un bouton macro : icône, libellé, couleur et encre assortie.
export function MacroFace({ macro, label, active, ...attributes }: FaceProps) {
  const color = active && macro.colorOn ? macro.colorOn : macro.color;
  const ref = useInk<HTMLButtonElement>(color);
  const display = macro.display === "icon" && !hasIcon(macro) ? "" : macro.display ?? "";
  return (
    <button
      ref={ref}
      type="button"
      className="toggle macro"
      data-mode={macro.mode}
      data-wide={Boolean(macro.wide)}
      data-display={display || undefined}
      data-size={macro.size || undefined}
      // Sans libellé à l'écran, le bouton garde son nom pour qui ne le voit pas.
      aria-label={display === "icon" ? macro.label : undefined}
      // Un mot trop long pour une case étroite s'écrit plus petit plutôt que d'être coupé.
      data-long={macro.label.split(/\s+/).some(word => word.length > MACRO_LONG_WORD)}
      {...colorProps(color)}
      {...attributes}
    >
      <span className="macro-icon"><MacroIcon macro={macro} /></span>
      <span className="macro-label">{label ?? macro.label}</span>
    </button>
  );
}

export const MacroButton = memo(function MacroButton({ macro }: { macro: Macro }) {
  const [armed, confirm] = useSecondTap();
  const [flash, setFlash] = useState(false);
  const [held, setHeld] = useState(false);
  // Un bouton qui quitte l'écran ne reste pas enfoncé.
  useEffect(() => () => releaseMacro(macro.id), [macro.id]);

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

  const trigger = () => {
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
    />
  );
});
