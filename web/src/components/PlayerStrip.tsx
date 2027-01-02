import { useRef, useState, type PointerEvent } from "react";
import { createPortal } from "react-dom";
import { post } from "../api";
import { overStrip, shortcutMacros, shortcutSlotAt, shortcutSlots } from "../lib/shortcuts";
import { currentPage, useStore, type ShortcutDrop } from "../store";
import type { Macro, Track } from "../types";
import { placeShortcut, removeShortcut, report, setShortcutDrop, showToast } from "../ui";
import { glassHost, Lens, useGlassSkin } from "./Lens";
import { Glyph } from "./Glyph";
import { MacroButton, MacroFace } from "./MacroButton";
import { NavTabs } from "./NavTabs";
import { TrackProgress } from "./TrackProgress";

// Bandeau du bas, sur tablette : le morceau en cours et quelques raccourcis, sous la main
// sur toutes les pages. Les commandes vont au lecteur que le bandeau montre. Ce qu'il
// montre se règle par appareil ; pendant le rangement du pavé, ses raccourcis deviennent
// des emplacements où déposer un bouton.

const DRAG_THRESHOLD_PX = 8;   // en deçà, c'est un appui
const ROOMY_COUNT = 3;         // au-delà, le bandeau se serre : ses raccourcis rapetissent

const pressMedia = (key: string) => () => { post("/api/media", { key }).catch(report); };
const choosePlayer = (player: string) => { post("/api/media/player", { player }).catch(report); };

// Plusieurs lecteurs ouverts : on choisit lequel le bandeau montre et commande. Serré par
// des raccourcis en plus, le choix tient en un seul bouton, qui passe au lecteur suivant.
function PlayerChoice({ track, compact }: { track: Track; compact: boolean }) {
  const players = track.players ?? [];
  if (players.length < 2) return null;
  if (compact) {
    const at = Math.max(players.findIndex(player => player.id === track.player), 0);
    const shown = players[at];
    const next = players[(at + 1) % players.length];
    return (
      <div id="strip-players" className="strip-players" data-compact="true" role="group" aria-label="Lecteur montré">
        <button type="button" data-playing={shown.playing} aria-pressed="true" aria-label={`${shown.name}, ${shown.playing ? "en lecture" : "en pause"} ; passer à ${next.name}`} onClick={() => choosePlayer(next.id)}>
          {shown.name}
          <Glyph name="chevron-down" />
        </button>
      </div>
    );
  }
  return (
    <div id="strip-players" className="strip-players" role="group" aria-label="Lecteur montré">
      {players.map(player => (
        <button key={player.id} type="button" data-playing={player.playing} aria-pressed={player.id === track.player} aria-label={`${player.name}, ${player.playing ? "en lecture" : "en pause"}`} onClick={() => choosePlayer(player.id)}>
          {player.name}
        </button>
      ))}
    </div>
  );
}

function Player({ track, compact }: { track: Track; compact: boolean }) {
  return (
    <>
      {track.picture
        ? <img className="strip-cover" alt="" draggable={false} src={`/api/nowplaying/picture?v=${track.picture}`} />
        : <span className="strip-cover" aria-hidden="true"><Glyph name="music" /></span>}
      <p className="strip-text">
        <strong id="strip-title">{track.title || "Sans titre"}</strong>
        <small>{[track.artist, track.playing ? "" : "en pause"].filter(Boolean).join(" · ")}</small>
      </p>
      <div id="strip-keys" className="strip-keys" role="group" aria-label="Commandes de lecture">
        <button type="button" data-key="previous" aria-label="Piste précédente" onClick={pressMedia("previous")}><Glyph name="skip-back" /></button>
        <button type="button" data-key="playPause" aria-label={track.playing ? "Pause" : "Lecture"} aria-pressed={track.playing} onClick={pressMedia("playPause")}><Glyph name={track.playing ? "pause" : "play"} /></button>
        <button type="button" data-key="next" aria-label="Piste suivante" onClick={pressMedia("next")}><Glyph name="skip-forward" /></button>
      </div>
      {/* À part, pour que seule cette ligne se redessine au fil de la lecture. */}
      {track.duration > 0 ? <TrackProgress track={track} layout="strip" /> : <span className="strip-space" />}
      <PlayerChoice track={track} compact={compact} />
    </>
  );
}

// Un emplacement de raccourci, pendant le rangement du pavé. Un bouton du pavé s'y dépose ;
// le raccourci qui l'occupe se glisse sur un autre emplacement, ou hors du bandeau pour
// en sortir.
function Slot({ slot, macro, drop }: { slot: number; macro?: Macro; drop: ShortcutDrop | null }) {
  const start = useRef<{ x: number; y: number } | null>(null);
  const [ghost, setGhost] = useState<{ x: number; y: number; leaving: boolean } | null>(null);

  const stop = () => {
    start.current = null;
    setGhost(null);
    setShortcutDrop(null);
  };
  // L'emplacement visé par le doigt : un autre que le sien.
  const targetAt = (x: number, y: number) => {
    const target = shortcutSlotAt(x, y);
    return target === slot ? null : target;
  };
  const move = (event: PointerEvent<HTMLDivElement>) => {
    const from = start.current;
    if (!from || !macro) return;
    if (!ghost && Math.hypot(event.clientX - from.x, event.clientY - from.y) < DRAG_THRESHOLD_PX) return;
    const target = targetAt(event.clientX, event.clientY);
    setGhost({ x: event.clientX, y: event.clientY, leaving: !overStrip(event.clientX, event.clientY) });
    setShortcutDrop(target === null ? null : { slot: target, fits: true });
  };
  const release = (event: PointerEvent<HTMLDivElement>) => {
    const dropping = ghost !== null;
    stop();
    if (!dropping || !macro) return;
    const target = targetAt(event.clientX, event.clientY);
    if (target !== null) {
      placeShortcut(macro.id, target);
    } else if (!overStrip(event.clientX, event.clientY)) {
      removeShortcut(macro.id);
      showToast(`« ${macro.label} » quitte le bandeau`);
    }
  };
  return (
    <div
      className="shortcut-slot"
      data-slot={slot}
      data-id={macro?.id}
      data-empty={macro ? undefined : "true"}
      data-dormant={macro?.dormant || undefined}
      data-target={drop?.slot === slot ? (drop.fits ? "ok" : "no") : undefined}
      data-dragging={ghost !== null || undefined}
      onPointerDown={event => {
        if (!macro) return;
        start.current = { x: event.clientX, y: event.clientY };
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerMove={move}
      onPointerUp={release}
      onPointerCancel={stop}
    >
      {macro ? <MacroFace macro={macro} tabIndex={-1} /> : <Glyph name="plus" />}
      {ghost && macro && createPortal(
        <span className="pad-drawer-ghost" data-free={ghost.leaving ? "false" : undefined} style={{ left: ghost.x, top: ghost.y }} aria-hidden="true">
          {ghost.leaving ? `Retirer « ${macro.label} »` : macro.label}
        </span>,
        document.body,
      )}
    </div>
  );
}

const NO_MACROS: Macro[] = [];

export function PlayerStrip() {
  const track = useStore(state => state.playing);
  const blocked = useStore(state => state.stale || state.locked);
  const macros = useStore(state => state.server?.macros) ?? NO_MACROS;
  const chosen = useStore(state => state.shortcuts);
  const count = useStore(state => state.shortcutCount);
  const withPlayer = useStore(state => state.stripPlayer);
  const drop = useStore(state => state.shortcutDrop);
  // Le pavé se range : le bandeau montre ses emplacements, vides compris.
  const editing = useStore(state => state.arranging && currentPage(state) === "pad" && !state.stale && !state.locked);

  const slots = shortcutSlots(macros, chosen, count);
  const shortcuts = editing
    ? Array.from({ length: count }, (_, slot) => <Slot key={slot} slot={slot} macro={slots[slot]} drop={drop} />)
    : shortcutMacros(macros, chosen, count).map(macro => <MacroButton key={macro.id} macro={macro} />);
  const compact = count > ROOMY_COUNT;
  const glass = useGlassSkin();
  return (
    <footer id="player-strip" className="player-strip" data-player={withPlayer ? undefined : "off"} data-compact={compact || undefined} {...glassHost(glass)}>
      <Lens floating />
      <NavTabs />
      {/* Réglages bloqués : le lecteur et les raccourcis ne répondent plus, la navigation si. */}
      <div className="strip-content" inert={blocked}>
      {withPlayer && (track?.found
        // Les onglets ont pris leur place dans le bandeau : le choix du lecteur tient en un bouton.
        ? <Player track={track} compact />
        : <p className="strip-idle"><Glyph name="music" outline />Rien en lecture sur le PC</p>)}
      {shortcuts.length > 0 && (
        <div id="shortcuts" className="shortcuts" role="group" aria-label="Raccourcis" data-editing={editing || undefined}>
          {shortcuts}
        </div>
      )}
      </div>
    </footer>
  );
}
