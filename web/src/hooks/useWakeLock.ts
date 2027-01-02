import { useEffect } from "react";
import { useStore } from "../store";

// Le navigateur ne propose de garder l'écran allumé qu'aux pages sécurisées (HTTPS, ou le PC lui-même).
export const wakeLockAvailable = () => typeof navigator !== "undefined" && "wakeLock" in navigator;

// Tant que le réglage est allumé et la page affichée, l'appareil ne se met pas en veille. Le
// navigateur relâche le verrou dès que la page est masquée : on le redemande à son retour.
export function useWakeLock() {
  const wanted = useStore(state => state.awake);
  useEffect(() => {
    if (!wanted || !wakeLockAvailable()) return;
    let sentinel: WakeLockSentinel | null = null;
    let cancelled = false;
    const acquire = () => {
      if (document.visibilityState !== "visible" || (sentinel && !sentinel.released)) return;
      navigator.wakeLock.request("screen")
        .then(lock => {
          if (cancelled) void lock.release();
          else sentinel = lock;
        })
        .catch(() => {
          // Refusé (batterie faible, économie d'énergie) : l'écran suit alors le réglage de
          // l'appareil, et on redemandera au prochain retour sur la page.
        });
    };
    acquire();
    document.addEventListener("visibilitychange", acquire);
    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", acquire);
      void sentinel?.release();
    };
  }, [wanted]);
}
