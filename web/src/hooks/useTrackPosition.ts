import { useEffect, useState } from "react";
import { useStore } from "../store";

const TICK_MS = 500;

// Où en est le morceau en cours, en millisecondes. Le PC ne redit la position que
// lorsqu'elle saute : entre-temps, tant que le morceau joue, elle avance ici, à l'horloge
// de l'appareil. Vaut 0 quand le lecteur n'annonce pas de durée.
export function useTrackPosition(): number {
  const track = useStore(state => state.playing);
  const receivedAt = useStore(state => state.playingAt);
  const [now, setNow] = useState(() => performance.now());
  const moving = Boolean(track?.found && track.playing && track.duration > 0);
  useEffect(() => {
    if (!moving) return;
    const timer = setInterval(() => setNow(performance.now()), TICK_MS);
    return () => clearInterval(timer);
  }, [moving]);
  if (!track?.found || track.duration <= 0) return 0;
  const elapsed = track.playing ? Math.max(0, now - receivedAt) : 0;
  return Math.min(track.position + elapsed, track.duration);
}
