import { useStore } from "../store";

// La palette de la page où se trouve un bouton ; rien pour les couleurs d'origine. La
// première page, comme un pavé sans page, est rangée sous un nom vide.
export function usePagePalette(page: string | undefined): string | undefined {
  return useStore(state => {
    const server = state.server;
    if (!server) return undefined;
    const key = page && page !== server.macroPages[0] ? page : "";
    return server.macroPalettes?.[key] || undefined;
  });
}
