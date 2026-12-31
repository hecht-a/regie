import { useLayoutEffect, useState, type RefObject } from "react";

export interface Size { width: number; height: number }

// Dimensions d'un élément, tenues à jour quand la fenêtre ou la mise en page change.
// Avec `keepHidden`, un élément masqué garde ses dernières dimensions : ce qu'il contient reste
// en place, prêt à reparaître sans attendre une nouvelle mesure.
export function useElementSize(ref: RefObject<HTMLElement | null>, keepHidden = false): Size {
  const [size, setSize] = useState<Size>({ width: 0, height: 0 });
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const measure = () => setSize(current => {
      const { clientWidth: width, clientHeight: height } = element;
      if (keepHidden && width === 0 && height === 0) return current;
      return current.width === width && current.height === height ? current : { width, height };
    });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref, keepHidden]);
  return size;
}
