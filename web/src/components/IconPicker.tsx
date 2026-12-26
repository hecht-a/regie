import { useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { searchKey } from "../lib/format";
import { ICON_THEMES, findIcon, iconCaption, iconName, iconValue } from "../lib/icons";
import { Dialog } from "./Dialog";
import { Glyph, IconMark } from "./Glyph";

// Sélecteur d'icône : les icônes de Régie par thème, avec une recherche. Un émoji reste
// possible, en second plan. Pour un bouton qui s'allume, deux emplacements : l'icône au
// repos et celle de l'état allumé.

// Émojis proposés à qui en préfère un ; n'importe quel autre se tape dans le champ.
const EMOJI_SETS: readonly (readonly [caption: string, emojis: readonly string[]])[] = [
  ["Son", ["🎤", "🎙️", "🔇", "🔈", "🔉", "🔊", "🎧", "📢", "🔔", "🔕", "🎚️", "🎛️"]],
  ["Musique", ["🎵", "🎶", "🎸", "🎹", "🥁", "🎷", "🎺", "🎻", "📻", "💿", "▶️", "⏸️", "⏯️", "⏹️", "⏺️", "⏭️", "⏮️", "🔀", "🔁"]],
  ["Jeu et discussion", ["🎮", "🕹️", "🎲", "🏆", "⚔️", "🚗", "💬", "🗨️", "📞", "📹", "👥", "🤫", "🤧"]],
  ["PC et écran", ["🖥️", "💻", "⌨️", "🖱️", "🌐", "📁", "📷", "🎬", "📺", "🔒", "🔓", "⚙️", "🔌", "🔋", "💡", "🌙", "☀️"]],
  ["Divers", ["⭐", "❤️", "⚡", "🔥", "✅", "❌", "⚠️", "⏰", "⏱️", "🏠", "☕", "🍿", "🚀", "🎯"]],
];
const EMOJI_MAX = 8;

type Slot = "rest" | "on";
type Tab = "icons" | "image";

interface SlotProps {
  id: string;
  caption: string;
  detail: string;
  checked: boolean;
  onPick: () => void;
  children: ReactNode;
}

function SlotButton({ id, caption, detail, checked, onPick, children }: SlotProps) {
  return (
    <button type="button" id={id} className="icon-slot" role="radio" aria-checked={checked} onClick={onPick}>
      <span className="icon-slot-mark" aria-hidden="true">{children}</span>
      <span className="icon-slot-text">
        <strong>{caption}</strong>
        <small>{detail}</small>
      </span>
    </button>
  );
}

// Les icônes que retient une recherche, thème par thème ; sans recherche, toutes.
function matchingThemes(search: string) {
  const wanted = searchKey(search.trim());
  const matches = (name: string) => !wanted || name.includes(wanted) || searchKey(findIcon(name)?.label ?? "").includes(wanted);
  return ICON_THEMES.map(([caption, names]) => [caption, names.filter(matches)] as const).filter(([, names]) => names.length > 0);
}

interface Props {
  title: string;
  hint: string;
  icon: string;
  onIcon: (icon: string) => void;
  // Icône de l'état allumé, pour un bouton qui s'allume. Sans `onIconOn`, une seule icône.
  iconOn?: string;
  onIconOn?: (icon: string) => void;
  preview?: ReactNode;
  image?: ReactNode;   // de quoi envoyer une image, là où elle peut remplacer l'icône
  onClose: () => void;
}

// Le sélecteur n'existe que le temps de son ouverture : l'appelant le monte et le démonte.
export function IconPicker({ title, hint, icon, onIcon, iconOn = "", onIconOn, preview, image, onClose }: Props) {
  const [slot, setSlot] = useState<Slot>("rest");
  const [tab, setTab] = useState<Tab>("icons");
  const [search, setSearch] = useState("");
  // Un bouton qui porte déjà un émoji s'ouvre sur les émojis.
  const [emojiOpen, setEmojiOpen] = useState(() => Boolean(icon) && !iconName(icon));

  const lights = onIconOn !== undefined;
  const editsOn = lights && slot === "on";
  const value = editsOn ? iconOn : icon;
  const set = (next: string) => (editsOn && onIconOn ? onIconOn(next) : onIcon(next));
  // Toucher l'icône déjà choisie la retire.
  const pick = (picked: string) => set(picked === value ? "" : picked);
  const chosen = iconName(value);
  const emoji = chosen ? "" : value;
  const themes = matchingThemes(search);

  // La fenêtre se pose sur la page entière : elle s'ouvre par-dessus les réglages ou le
  // panneau d'une voie, sans faire partie de leur formulaire.
  return createPortal(
    <Dialog id="icon-picker" className="sheet icon-picker" labelledBy="icon-picker-title" open onClose={onClose}>
      <header className="sheet-head">
        <div>
          <h2 id="icon-picker-title">{title}</h2>
          <p>{hint}</p>
        </div>
        <button type="button" id="icon-picker-close" className="sheet-close" onClick={onClose}>Terminé</button>
      </header>
      <div className="icon-picker-top">
        {preview}
        {image && (
          <div className="settings-tabs" role="tablist" aria-label="Icône ou image">
            <button type="button" role="tab" data-icon-tab="icons" aria-selected={tab === "icons"} onClick={() => setTab("icons")}>Icônes</button>
            <button type="button" role="tab" data-icon-tab="image" aria-selected={tab === "image"} onClick={() => setTab("image")}>Image</button>
          </div>
        )}
        {/* Une image vaut pour les deux états : les emplacements ne servent qu'aux icônes. */}
        {lights && tab === "icons" && (
          <div className="icon-slots" role="radiogroup" aria-label="État du bouton dont tu choisis l'icône">
            <SlotButton id="icon-slot-rest" caption="Au repos" detail={icon ? iconCaption(icon) : "Aucune icône"} checked={slot === "rest"} onPick={() => setSlot("rest")}>
              <IconMark value={icon} outline />
            </SlotButton>
            <SlotButton id="icon-slot-on" caption="Allumé" detail={iconOn ? iconCaption(iconOn) : "La même, pleine"} checked={slot === "on"} onPick={() => setSlot("on")}>
              <IconMark value={iconOn || icon} />
            </SlotButton>
          </div>
        )}
        {tab === "icons" && (
          <label className="icon-search">
            <Glyph name="search" />
            <input
              id="icon-search"
              type="search"
              placeholder="Chercher : casque, micro, jeu…"
              aria-label="Chercher une icône"
              autoComplete="off"
              enterKeyHint="search"
              value={search}
              onChange={event => setSearch(event.target.value)}
            />
          </label>
        )}
      </div>
      <div className="icon-picker-body">
        {tab === "image" ? image : (
          <>
            {themes.map(([caption, names]) => (
              <div key={caption} className="icon-choices" role="group" aria-label={`Icônes : ${caption}`}>
                <span className="icon-set-caption">{caption}</span>
                {names.map(name => (
                  <button key={name} type="button" data-icon-choice={name} aria-label={findIcon(name)?.label} aria-pressed={name === chosen} onClick={() => pick(iconValue(name))}>
                    <Glyph name={name} />
                  </button>
                ))}
              </div>
            ))}
            {themes.length === 0 && <p id="icon-search-empty" className="settings-hint" role="status">Aucune icône ne correspond.</p>}
            <button type="button" id="icon-emoji-toggle" className="text-link" aria-expanded={emojiOpen} onClick={() => setEmojiOpen(!emojiOpen)}>
              Utiliser un émoji à la place
            </button>
            {emojiOpen && (
              <div id="icon-emojis" className="icon-sets">
                <input id="icon-emoji" type="text" maxLength={EMOJI_MAX} autoComplete="off" placeholder="Un émoji" aria-label="Émoji" value={emoji} onChange={event => set(event.target.value)} />
                {EMOJI_SETS.map(([caption, emojis]) => (
                  <div key={caption} className="icon-choices" role="group" aria-label={`Émojis : ${caption}`}>
                    <span className="icon-set-caption">{caption}</span>
                    {emojis.map(choice => (
                      <button key={choice} type="button" aria-pressed={choice === emoji} onClick={() => pick(choice)}>{choice}</button>
                    ))}
                  </div>
                ))}
              </div>
            )}
          </>
        )}
      </div>
    </Dialog>,
    document.body,
  );
}
