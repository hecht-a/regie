import { useEffect, useRef, useState, type CSSProperties, type MouseEvent } from "react";
import { post } from "../api";
import { useCoverTint } from "../hooks/useCoverTint";
import { useTrackPosition } from "../hooks/useTrackPosition";
import { formatClock } from "../lib/format";
import { useStore } from "../store";
import { report, setResting } from "../ui";
import { Glyph } from "./Glyph";

// Écran de repos : l'heure en grand et le morceau en cours, sur fond noir, avec une lueur
// de la teinte de la pochette. Il s'affiche à
// la demande, ou après un moment sans appui ; un appui n'importe où le referme. La page
// est servie en HTTP simple : elle ne peut pas empêcher l'appareil de se mettre en veille.

const MINUTE_MS = 60_000;
const CLOCK_TICK_MS = 1000;
const SHIFT_STEPS = 5;    // positions du léger décalage, pour ne pas marquer l'écran
const SHIFT_PX = 8;
const ACTIVITY = ["pointerdown", "pointermove", "keydown", "wheel"] as const;

const clockFormat = new Intl.DateTimeFormat("fr-FR", { hour: "2-digit", minute: "2-digit" });
const dateFormat = new Intl.DateTimeFormat("fr-FR", { weekday: "long", day: "numeric", month: "long" });
const pressMedia = (key: string) => (event: MouseEvent) => {
  event.stopPropagation();   // commander le lecteur ne referme pas l'écran de repos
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

function RestContent() {
  const track = useStore(state => state.playing);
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
      <p className="rest-hint">Touche l'écran pour revenir</p>
    </div>
  );
}

export function RestScreen() {
  useIdleRest();
  const resting = useStore(state => state.resting);
  const picture = useStore(state => (state.playing?.found ? state.playing.picture : undefined));
  const cover = useCoverTint(resting ? picture : undefined);
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    // Ouverte en dernier, la fenêtre passe devant toutes les autres, réglages compris.
    if (resting && !dialog.open) dialog.showModal();
    else if (!resting && dialog.open) dialog.close();
  }, [resting]);
  return (
    <dialog ref={ref} id="rest" className="rest" aria-label="Écran de repos" data-cover={cover ? "" : undefined} style={cover ? { "--cover": cover } as CSSProperties : undefined} onClose={() => setResting(false)} onClick={() => setResting(false)}>
      {resting && <RestContent />}
    </dialog>
  );
}
