import { useEffect, useRef, type CSSProperties } from "react";
import { AppsSheet } from "./components/AppsSheet";
import { Bank, PinnedChannel } from "./components/Bank";
import { ChannelSheet } from "./components/ChannelSheet";
import { LinkSheet } from "./components/LinkSheet";
import { MacroPanel } from "./components/MacroPanel";
import { Messages, ReorderBar } from "./components/Messages";
import { Patch } from "./components/Patch";
import { RestScreen } from "./components/RestScreen";
import { Settings } from "./components/settings/Settings";
import { Splitter } from "./components/Splitter";
import { Toast } from "./components/Toast";
import { TopBar } from "./components/TopBar";
import { classes } from "./lib/format";
import { releaseHeldMacros } from "./macros";
import { getState, useStore } from "./store";
import { selectTab, setScreen } from "./ui";

const SCALE_MARKS = [["+12", 1], ["0", 0.8333], ["−12", 0.6667], ["−24", 0.5], ["−36", 0.3333], ["−48", 0.1667], ["−60", 0]] as const;

// Graduations en décibels, à gauche des faders de la console.
function Scale() {
  return (
    <div className="scale" aria-hidden="true">
      <div className="scale-marks">
        {SCALE_MARKS.map(([label, at]) => <span key={label} style={{ "--at": at } as CSSProperties}>{label}</span>)}
      </div>
    </div>
  );
}

// La feuille de style lit la vue et le mode en cours sur <body>, et l'épaisseur du trait
// des icônes sur la page entière : elle vaut aussi pour les fenêtres.
function useBodyFlags(screen: string, reordering: boolean, iconStroke: string) {
  useEffect(() => { document.body.dataset.view = screen; }, [screen]);
  useEffect(() => { document.body.dataset.reorder = String(reordering); }, [reordering]);
  useEffect(() => { document.documentElement.dataset.iconStroke = iconStroke; }, [iconStroke]);
}

// Un bouton maintenu ne survit ni au blocage des réglages, ni à la mise en veille, ni à
// la fermeture de la page.
function useMacroSafety(blocked: boolean) {
  useEffect(() => { if (blocked) releaseHeldMacros(); }, [blocked]);
  useEffect(() => {
    const onHidden = () => { if (document.visibilityState === "hidden") releaseHeldMacros(); };
    window.addEventListener("pagehide", releaseHeldMacros);
    document.addEventListener("visibilitychange", onHidden);
    return () => {
      window.removeEventListener("pagehide", releaseHeldMacros);
      document.removeEventListener("visibilitychange", onHidden);
    };
  }, []);
}

export function App() {
  const screen = useStore(state => state.screen);
  const reordering = useStore(state => state.reordering);
  const blocked = useStore(state => state.stale || state.locked);
  const windowOpen = useStore(state => state.sheet !== null || state.linkSheet !== null || state.settings.open || state.apps);
  const macroCount = useStore(state => state.server?.macros.length);
  const main = useRef<HTMLElement>(null);
  const iconStroke = useStore(state => state.iconStroke);
  useBodyFlags(screen, reordering, iconStroke);
  useMacroSafety(blocked);

  // Plus aucune macro alors que leur onglet ou leur pavé est ouvert : retour à la console.
  // Tant que le serveur n'a rien dit, on ne conclut pas : le pavé retenu doit survivre au démarrage.
  useEffect(() => {
    if (macroCount !== 0) return;
    if (getState().tab === "macros") selectTab("strips");
    if (getState().screen === "pad") setScreen("console");
  }, [macroCount]);

  return (
    <>
      <TopBar />
      <Messages />
      {/* Une fenêtre ouverte affiche elle-même les messages brefs, pour qu'ils restent visibles. */}
      {!windowOpen && <Toast />}
      <ReorderBar />
      {/* Réglages bloqués : la console entière ne répond plus, macros comprises. */}
      <main ref={main} className={classes(screen === "patch" && "is-patch", screen === "pad" && "is-pad") || undefined} inert={blocked}>
        <Patch />
        <div id="mixer" className="mixer">
          <Scale />
          <PinnedChannel />
          <Bank bank="strips" />
          <Bank bank="buses" />
        </div>
        <Splitter container={main} />
        <MacroPanel />
      </main>
      <ChannelSheet />
      <LinkSheet />
      <AppsSheet />
      <Settings />
      <RestScreen />
    </>
  );
}
