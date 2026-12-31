import { useEffect, useState, type KeyboardEvent, type PointerEvent } from "react";
import { post } from "../api";
import { useTrackPosition } from "../hooks/useTrackPosition";
import { formatClock } from "../lib/format";
import { getState, setState } from "../store";
import type { Track } from "../types";
import { report } from "../ui";

// Où en est le morceau : une barre et ses temps. Quand le lecteur l'accepte, toucher ou
// glisser la barre place la lecture à cet endroit ; sinon elle ne fait que montrer.

const KEY_STEP_MS = 5000;   // une flèche du clavier avance ou recule d'autant
const FRESH_TRACK_MS = 1500;

// Un morceau vient de changer : le lecteur du PC redit sa position en plusieurs fois (celle
// de l'ancien, puis zéro). Pendant ce court moment la barre se place d'un coup, sans glisser
// à reculons.
function useFreshTrack(identity: string): boolean {
  const [fresh, setFresh] = useState(false);
  useEffect(() => {
    setFresh(true);
    const timer = setTimeout(() => setFresh(false), FRESH_TRACK_MS);
    return () => clearTimeout(timer);
  }, [identity]);
  return fresh;
}

// La barre suit le doigt tout de suite ; le PC redit ensuite la vraie position. S'il
// refuse, elle revient où elle était.
function seekTo(position: number) {
  const { playing: before, playingAt } = getState();
  if (!before) return;
  const moved = { ...before, position };
  setState({ playing: moved, playingAt: performance.now() });
  post("/api/media/seek", { position: Math.round(position) }).catch(error => {
    if (getState().playing === moved) setState({ playing: before, playingAt });
    report(error);
  });
}

export function TrackProgress({ track, layout }: { track: Track; layout: "cell" | "strip" }) {
  const played = useTrackPosition();
  const [preview, setPreview] = useState<number | null>(null);   // position sous le doigt, pendant le glissé
  const fresh = useFreshTrack(`${track.title}\n${track.duration}`);
  const position = preview ?? played;
  const seekable = Boolean(track.seekable);
  const at = (event: PointerEvent<HTMLElement>) => {
    const zone = event.currentTarget.getBoundingClientRect();
    return Math.min(1, Math.max(0, (event.clientX - zone.left) / zone.width)) * track.duration;
  };
  const press = (event: PointerEvent<HTMLElement>) => {
    event.currentTarget.setPointerCapture(event.pointerId);
    setPreview(at(event));
  };
  const release = (event: PointerEvent<HTMLElement>) => {
    if (preview === null) return;
    setPreview(null);
    seekTo(at(event));
  };
  const onKey = (event: KeyboardEvent) => {
    const way = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    if (way === 0) return;
    event.preventDefault();
    seekTo(Math.min(track.duration, Math.max(0, played + way * KEY_STEP_MS)));
  };
  const fill = <span style={{ transform: `scaleX(${position / track.duration})` }} />;
  const barClass = layout === "strip" ? "strip-progress-bar" : "live-progress-bar";
  const bar = seekable
    ? (
      <span
        className="seek"
        data-dragging={preview !== null || undefined}
        style={{ "--at": position / track.duration } as React.CSSProperties}
        onPointerDown={press}
        onPointerMove={event => { if (preview !== null) setPreview(at(event)); }}
        onPointerUp={release}
        onPointerCancel={() => setPreview(null)}
      >
        <span className={barClass}>{fill}</span>
        <span className="seek-knob" aria-hidden="true" />
      </span>
    )
    : <span className={barClass}>{fill}</span>;
  const values = {
    role: seekable ? "slider" : "progressbar",
    "aria-label": seekable ? "Avancer dans le morceau" : "Avancement du morceau",
    "aria-valuemin": 0,
    "aria-valuemax": Math.round(track.duration / 1000),
    "aria-valuenow": Math.floor(position / 1000),
    "aria-valuetext": `${formatClock(position)} sur ${formatClock(track.duration)}`,
    ...(seekable && { tabIndex: 0, onKeyDown: onKey }),
  };
  return layout === "strip"
    ? (
      <div className="strip-progress" data-seekable={seekable || undefined} data-fresh={fresh || undefined} {...values}>
        <small>{formatClock(position)}</small>
        {bar}
        <small>{formatClock(track.duration)}</small>
      </div>
    )
    : (
      <span className="live-progress" data-seekable={seekable || undefined} data-fresh={fresh || undefined} {...values}>
        {bar}
        <small>{formatClock(position)} / {formatClock(track.duration)}</small>
      </span>
    );
}
