import { useSyncExternalStore } from "react";

// Vue console (faders verticaux, banques côte à côte) à partir de cette largeur ; en
// dessous, vue liste. La même limite figure dans la feuille de style.
export const CONSOLE_LAYOUT = "(min-width: 720px)";

export function useMediaQuery(query: string): boolean {
  return useSyncExternalStore(
    listener => {
      const media = window.matchMedia(query);
      media.addEventListener("change", listener);
      return () => media.removeEventListener("change", listener);
    },
    () => window.matchMedia(query).matches,
  );
}

export const useConsoleLayout = () => useMediaQuery(CONSOLE_LAYOUT);
