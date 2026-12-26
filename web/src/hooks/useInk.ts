import { useLayoutEffect, useRef } from "react";
import { inkFor } from "../lib/color";

// Choisit l'encre (sombre ou claire) lisible sur la couleur d'un élément, une fois
// celui-ci dans la page, et la pose dans data-ink. La palette de la page change la teinte
// d'une couleur sans changer son nom : l'encre se recalcule avec elle.
export function useInk<T extends HTMLElement>(color: string | undefined, palette?: string) {
  const ref = useRef<T>(null);
  useLayoutEffect(() => {
    if (ref.current) ref.current.dataset.ink = color ? inkFor(ref.current) : "";
  }, [color, palette]);
  return ref;
}
