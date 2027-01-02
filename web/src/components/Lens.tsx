import { lazy, Suspense } from "react";
import type { GlassLayerProps } from "../glass/glass-layer";
import { useStore } from "../store";

// Verre de la bibliothèque Liquid Glass UI (dossier glass, licence MIT) : une lentille WebGL qui
// dépolit et courbe ce qui se trouve derrière l'élément. À poser en PREMIER enfant d'un élément
// marqué par `glassHost()`. Habillage « Régie » : rien n'est rendu, ni même chargé. Sans WebGL2,
// l'élément garde son allure CSS (un verre dépoli ordinaire).

const GlassLayer = lazy(() => import("../glass/glass-layer").then(module => ({ default: module.GlassLayer })));

export const useGlassSkin = () => useStore(state => state.skin === "glass");

// Les attributs de l'élément qui porte le verre.
export const glassHost = (glass: boolean) => (glass ? { "data-glass-host": "" } : {});

// Un panneau ou une tuile : verre dépoli, immobile sous le doigt.
export function Lens(props: GlassLayerProps) {
  const glass = useGlassSkin();
  if (!glass) return null;
  return (
    <Suspense fallback={null}>
      <GlassLayer material="clear" surface="frosted" swell={false} pull={false} {...props} />
    </Suspense>
  );
}
