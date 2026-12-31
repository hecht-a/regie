import { useStore } from "../store";
import { useMediaQuery } from "./useMediaQuery";

const REDUCED_MOTION = "(prefers-reduced-motion: reduce)";

// Vrai quand rien ne doit bouger pour le plaisir : l'appareil le demande (« réduire les
// animations »), ou les animations sont éteintes dans les réglages de Régie.
export function useCalm(): boolean {
  const off = useStore(state => !state.animations);
  const reduced = useMediaQuery(REDUCED_MOTION);
  return off || reduced;
}
