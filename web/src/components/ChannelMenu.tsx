import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { post } from "../api";
import { displayName, originalName } from "../lib/format";
import { setHidden } from "../mixer";
import { useStore, type ChannelMenuState } from "../store";
import { TARGETS, type Channel } from "../types";
import { closeChannelMenu, notify, report, showToast } from "../ui";
import { ColorField } from "./ChannelSheet";
import { Glyph } from "./Glyph";

// Menu d'une voie, ouvert par un appui long sur son nom : les réglages qu'on fait d'un
// geste, sans ouvrir son détail. Il se pose sous le nom, et un appui à côté le referme.

const NAME_MAX = 24;       // comme dans le détail de la voie
const EDGE_PX = 8;         // marge gardée avec les bords de l'écran
const GAP_PX = 6;          // écart avec le nom de la voie

const within = (value: number, last: number) => Math.max(EDGE_PX, Math.min(value, last));

function Menu({ menu, channel }: { menu: ChannelMenuState; channel: Channel }) {
  const { bank, index } = menu;
  const target = TARGETS[bank];
  const name = displayName(channel);
  const ref = useRef<HTMLDivElement>(null);
  const [renaming, setRenaming] = useState(false);
  const [label, setLabel] = useState(channel.label);
  const [place, setPlace] = useState<{ left: number; top: number } | null>(null);

  // Centré sous le nom, sans sortir de l'écran ; replacé quand sa taille change.
  useLayoutEffect(() => {
    const box = ref.current?.getBoundingClientRect();
    if (!box) return;
    setPlace({
      left: within(menu.x - box.width / 2, window.innerWidth - box.width - EDGE_PX),
      top: within(menu.y + GAP_PX, window.innerHeight - box.height - EDGE_PX),
    });
  }, [menu.x, menu.y, renaming]);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") closeChannelMenu(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const rename = (event: FormEvent) => {
    event.preventDefault();
    const wanted = label.trim();
    // L'icône de la voie voyage avec son nom : on la renvoie telle quelle.
    post("/api/name", { target, index, label: wanted, icon: channel.icon ?? "" })
      .then(notify(wanted ? `Voie renommée « ${wanted} »` : "Voie rendue à son nom d'origine"))
      .catch(report);
    closeChannelMenu();
  };
  const hide = () => {
    setHidden(bank, index, true);
    showToast(`« ${name} » est masquée : Réglages › Voies la ramène`);
    closeChannelMenu();
  };
  const toPad = () => {
    post("/api/macros/save", { kind: "strip", label: name, channels: [{ target, index }] }).then(notify(`« ${name} » est sur le pavé`)).catch(report);
    closeChannelMenu();
  };

  return (
    <>
      <div className="channel-menu-backdrop" onPointerDown={closeChannelMenu} />
      <div
        ref={ref}
        id="channel-menu"
        className="channel-menu"
        role="dialog"
        aria-label={`Actions sur ${name}`}
        data-bank={bank}
        data-index={index}
        style={place ?? { left: 0, top: 0, visibility: "hidden" }}
      >
        <p className="channel-menu-title"><strong>{name}</strong><small>{originalName(channel)}</small></p>
        {renaming ? (
          <form id="channel-menu-form" className="channel-menu-form" onSubmit={rename}>
            <input id="channel-menu-label" type="text" maxLength={NAME_MAX} autoComplete="off" enterKeyHint="done" autoFocus placeholder={channel.name} aria-label="Nom de la voie" value={label} onChange={event => setLabel(event.target.value)} />
            <button type="submit" id="channel-menu-save" className="primary" disabled={label.trim() === channel.label}>OK</button>
          </form>
        ) : (
          <>
            <ColorField id="channel-menu-swatches" bank={bank} index={index} channel={channel} />
            <button type="button" id="channel-menu-rename" onClick={() => setRenaming(true)}><Glyph name="title" />Renommer</button>
            <button type="button" id="channel-menu-pad" onClick={toPad}><Glyph name="grid" />Mettre sur le pavé</button>
            <button type="button" id="channel-menu-hide" onClick={hide}><Glyph name="x" />Masquer la voie</button>
          </>
        )}
      </div>
    </>
  );
}

export function ChannelMenu() {
  const menu = useStore(state => state.channelMenu);
  const channel = useStore(state => (state.channelMenu ? state.server?.[state.channelMenu.bank][state.channelMenu.index] : undefined));
  const blocked = useStore(state => state.stale || state.locked);
  // Verrou posé ou PC perdu : le menu ne reste pas ouvert sur une console qui ne répond plus.
  useEffect(() => {
    if (menu && (blocked || !channel || channel.hidden)) closeChannelMenu();
  }, [menu, blocked, channel]);
  if (!menu || !channel || blocked) return null;
  return <Menu key={`${menu.bank}:${menu.index}`} menu={menu} channel={channel} />;
}
