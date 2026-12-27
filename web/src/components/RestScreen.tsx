import { useEffect, useRef, useState, type CSSProperties, type MouseEvent, type PointerEvent } from "react";
import { post } from "../api";
import { useCoverTint } from "../hooks/useCoverTint";
import { useTrackPosition } from "../hooks/useTrackPosition";
import { formatClock } from "../lib/format";
import { shortcutMacros } from "../lib/shortcuts";
import { useStore } from "../store";
import type { Macro } from "../types";
import { report, setResting } from "../ui";
import { Glyph } from "./Glyph";
import { MacroButton } from "./MacroButton";

// Écran de repos : l'heure en grand, le morceau en cours et les raccourcis du bandeau, sur
// fond noir, avec une lueur de la teinte de la pochette. Il s'affiche à la demande, ou
// après un moment sans appui. On en sort d'un glissé vers le haut : un appui égaré ne le
// referme pas, et ses boutons agissent sans le quitter. Le simple appui reste au choix.
// La page est servie en HTTP simple : elle ne peut pas empêcher l'appareil de se mettre
// en veille.

const MINUTE_MS = 60_000;
const CLOCK_TICK_MS = 1000;
const SHIFT_STEPS = 5;    // positions du léger décalage, pour ne pas marquer l'écran
const SHIFT_PX = 8;
const SWIPE_EXIT_PX = 70;   // glissé vers le haut qui referme l'écran
const SWIPE_FADE_PX = 260;  // course au bout de laquelle le contenu a disparu
const TAP_SLACK_PX = 8;     // en deçà, le doigt n'a pas glissé : c'est un appui
const ACTIVITY = ["pointerdown", "pointermove", "keydown", "wheel"] as const;
const CONTROLS = "button, input, [role='slider']";

const clockFormat = new Intl.DateTimeFormat("fr-FR", { hour: "2-digit", minute: "2-digit" });
const dateFormat = new Intl.DateTimeFormat("fr-FR", { weekday: "long", day: "numeric", month: "long" });
const keepOpen = (event: MouseEvent) => event.stopPropagation();   // agir ne referme pas l'écran de repos
const pressMedia = (key: string) => (event: MouseEvent) => {
  keepOpen(event);
  post("/api/media", { key }).catch(report);
};

// Sans appui pendant le délai choisi sur cet appareil, l'écran de repos s'affiche.
function useIdleRest() {
  const delay = useStore(state => state.restDelay);
  const resting = useStore(state => state.resting);
  useEffect(() => {
    if (delay <= 0 || resting) return;
    let timer: ReturnType<typeof setTimeout>;
    const rearm = () => {
      clearTimeout(timer);
      timer = setTimeout(() => setResting(true), delay * MINUTE_MS);
    };
    rearm();
    for (const name of ACTIVITY) window.addEventListener(name, rearm, { capture: true, passive: true });
    return () => {
      clearTimeout(timer);
      for (const name of ACTIVITY) window.removeEventListener(name, rearm, { capture: true });
    };
  }, [delay, resting]);
}

const NO_MACROS: Macro[] = [];

// Les raccourcis du bandeau, repris ici ; celui qui affiche l'écran de repos n'y sert à rien.
function RestShortcuts() {
  const macros = useStore(state => state.server?.macros) ?? NO_MACROS;
  const chosen = useStore(state => state.shortcuts);
  const count = useStore(state => state.shortcutCount);
  const blocked = useStore(state => state.stale || state.locked);
  const shown = shortcutMacros(macros, chosen, count).filter(macro => macro.kind !== "rest");
  if (shown.length === 0) return null;
  return (
    <div id="rest-shortcuts" className="rest-shortcuts" role="group" aria-label="Raccourcis" inert={blocked} onClick={keepOpen}>
      {shown.map(macro => <MacroButton key={macro.id} macro={macro} />)}
    </div>
  );
}

// Le message bref de la page est caché sous l'écran de repos : il est repris ici.
function RestToast() {
  const toast = useStore(state => state.toast);
  return <p id="rest-toast" className="toast" role="status" data-kind={toast?.kind} hidden={!toast}>{toast?.text}</p>;
}

function RestContent({ nudge }: { nudge: number }) {
  const track = useStore(state => state.playing);
  const bySwipe = useStore(state => state.restExit === "swipe");
  const position = useTrackPosition();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), CLOCK_TICK_MS);
    return () => clearInterval(timer);
  }, []);
  // Chaque minute, le contenu se déplace de quelques points.
  const step = Math.floor(now / MINUTE_MS);
  const shift = (factor: number) => ((step * factor) % SHIFT_STEPS - (SHIFT_STEPS - 1) / 2) * SHIFT_PX;
  return (
    <div className="rest-content" style={{ transform: `translate(${shift(3)}px, ${shift(2)}px)` }}>
      <time id="rest-clock" className="rest-clock">{clockFormat.format(now)}</time>
      <p className="rest-date">{dateFormat.format(now)}</p>
      {track?.found && (
        <div className="rest-track">
          {track.picture
            ? <img className="rest-cover" alt="" draggable={false} src={`/api/nowplaying/picture?v=${track.picture}`} />
            : <span className="rest-cover" aria-hidden="true"><Glyph name="music" /></span>}
          <span className="rest-text">
            <strong id="rest-title">{track.title || "Sans titre"}</strong>
            <small>{[track.artist, track.playing ? "" : "en pause"].filter(Boolean).join(" · ")}</small>
          </span>
          <span className="rest-keys" role="group" aria-label="Commandes de lecture">
            <button type="button" data-key="playPause" aria-label={track.playing ? "Pause" : "Lecture"} aria-pressed={track.playing} onClick={pressMedia("playPause")}><Glyph name={track.playing ? "pause" : "play"} /></button>
            <button type="button" data-key="next" aria-label="Piste suivante" onClick={pressMedia("next")}><Glyph name="skip-forward" /></button>
          </span>
          {track.duration > 0 && (
            <span className="live-progress" aria-hidden="true">
              <span className="live-progress-bar"><span style={{ transform: `scaleX(${position / track.duration})` }} /></span>
              <small>{formatClock(position)} / {formatClock(track.duration)}</small>
            </span>
          )}
        </div>
      )}
      <RestShortcuts />
      {/* Un appui sans glissé relance l'animation de l'indication : la clé change. */}
      <p id="rest-hint" key={nudge} className="rest-hint" data-nudged={nudge > 0 || undefined}>
        {bySwipe && <Glyph name="chevron-up" />}
        {bySwipe ? "Glisse vers le haut pour revenir" : "Touche l'écran pour revenir"}
      </p>
    </div>
  );
}

export function RestScreen() {
  useIdleRest();
  const resting = useStore(state => state.resting);
  const bySwipe = useStore(state => state.restExit === "swipe");
  const picture = useStore(state => (state.playing?.found ? state.playing.picture : undefined));
  const cover = useCoverTint(resting ? picture : undefined);
  const ref = useRef<HTMLDialogElement>(null);
  const swipe = useRef<{ pointer: number; y: number } | null>(null);
  const [pull, setPull] = useState(0);     // course du glissé en cours, vers le haut
  const [nudge, setNudge] = useState(0);   // appuis sans glissé : l'indication se rappelle
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    // Ouverte en dernier, la fenêtre passe devant toutes les autres, réglages compris.
    if (resting && !dialog.open) dialog.showModal();
    else if (!resting && dialog.open) dialog.close();
    swipe.current = null;
    setPull(0);
    setNudge(0);
  }, [resting]);

  const pulled = (event: PointerEvent) => (swipe.current?.pointer === event.pointerId ? Math.max(0, swipe.current.y - event.clientY) : null);
  const begin = (event: PointerEvent<HTMLDialogElement>) => {
    // Un bouton de l'écran agit : le glissé part d'ailleurs.
    if (!bySwipe || (event.target as Element).closest(CONTROLS)) return;
    swipe.current = { pointer: event.pointerId, y: event.clientY };
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const follow = (event: PointerEvent) => {
    const distance = pulled(event);
    if (distance !== null) setPull(distance);
  };
  const end = (event: PointerEvent) => {
    const distance = pulled(event);
    if (distance === null) return;
    const moved = Math.abs(swipe.current!.y - event.clientY);
    swipe.current = null;
    setPull(0);
    if (distance >= SWIPE_EXIT_PX) setResting(false);
    else if (moved < TAP_SLACK_PX) setNudge(count => count + 1);
  };
  const cancel = () => {
    swipe.current = null;
    setPull(0);
  };

  const style = cover ? { "--cover": cover } as CSSProperties : undefined;
  // Le contenu suit le doigt et s'efface, sans attendre : le geste se voit aboutir.
  const pullStyle = pull > 0 ? { transform: `translateY(${-pull}px)`, opacity: Math.max(0, 1 - pull / SWIPE_FADE_PX) } : undefined;
  return (
    <dialog
      ref={ref}
      id="rest"
      className="rest"
      aria-label="Écran de repos"
      data-cover={cover ? "" : undefined}
      data-exit={bySwipe ? "swipe" : "tap"}
      style={style}
      onClose={() => setResting(false)}
      onClick={bySwipe ? undefined : () => setResting(false)}
      onPointerDown={begin}
      onPointerMove={follow}
      onPointerUp={end}
      onPointerCancel={cancel}
    >
      {resting && (
        <div className="rest-pull" data-pulling={pull > 0 || undefined} style={pullStyle}>
          <RestContent nudge={nudge} />
        </div>
      )}
      {resting && <RestToast />}
    </dialog>
  );
}
