import { useEffect, useLayoutEffect, useRef, type CSSProperties } from "react";
import { AppsSheet } from "./components/AppsSheet";
import { Bank, PinnedChannel } from "./components/Bank";
import { ChannelSheet } from "./components/ChannelSheet";
import { LinkSheet } from "./components/LinkSheet";
import { MacroPanel } from "./components/MacroPanel";
import { Messages, ReorderBar } from "./components/Messages";
import { Patch } from "./components/Patch";
import { GlassBackdrop } from "./components/GlassBackdrop";
import { ChannelMenu } from "./components/ChannelMenu";
import { PlayerStrip } from "./components/PlayerStrip";
import { RestScreen } from "./components/RestScreen";
import { ScenesPage } from "./components/ScenesPage";
import { Settings } from "./components/settings/Settings";
import { SettingsSide } from "./components/settings/SettingsSide";
import { Splitter } from "./components/Splitter";
import { Toast } from "./components/Toast";
import { TopBar } from "./components/TopBar";
import ClickSpark from "./bits/ClickSpark";
import { usePressSpread } from "./hooks/usePressSpread";
import { useSlipCancel } from "./hooks/useSlipCancel";
import { useCalm } from "./hooks/useCalm";
import { useWakeLock } from "./hooks/useWakeLock";
import { useConsoleLayout, useMediaQuery } from "./hooks/useMediaQuery";
import { classes } from "./lib/format";
import { releaseHeldMacros } from "./macros";
import { currentPage, getState, useStore } from "./store";
import { selectTab, setScreen } from "./ui";

const SCALE_MARKS = [["+12", 1], ["0", 0.8333], ["−12", 0.6667], ["−24", 0.5], ["−36", 0.3333], ["−48", 0.1667], ["−60", 0]] as const;

// Ce qui lance des étincelles sous le doigt : les boutons du pavé, où qu'ils soient montrés,
// et les choix des tuiles vivantes. Chacun annonce sa couleur dans la feuille de style.
const SPARK_TARGETS = "button.macro:not(.macro-title), .live-scenes button, .choice-options button";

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

// La feuille de style ne joue ses animations d'entrée que si elles sont permises.
function useMotionFlag(calm: boolean) {
  useLayoutEffect(() => { document.documentElement.dataset.motion = calm ? "off" : "on"; }, [calm]);
}

// Le thème suit l'appareil, sauf choix contraire fait sur celui-ci. La feuille de style le
// lit sur la page entière.
const LIGHT_DEVICE = "(prefers-color-scheme: light)";
function useTheme() {
  const chosen = useStore(state => state.theme);
  const lightDevice = useMediaQuery(LIGHT_DEVICE);
  const theme = chosen === "auto" ? (lightDevice ? "light" : "dark") : chosen;
  // Posé avant l'affichage : le passage animé d'un thème à l'autre photographie l'écran juste après.
  useLayoutEffect(() => { document.documentElement.dataset.theme = theme; }, [theme]);
  const skin = useStore(state => state.skin);
  useLayoutEffect(() => { document.documentElement.dataset.skin = skin; }, [skin]);
  const font = useStore(state => state.font);
  useEffect(() => { document.documentElement.dataset.font = font; }, [font]);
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
  const macroCount = useStore(state => state.server?.macros.length);
  const main = useRef<HTMLElement>(null);
  const calm = useCalm();
  const skin = useStore(state => state.skin);
  const arranging = useStore(state => state.arranging);
  const iconStroke = useStore(state => state.iconStroke);
  // Sur tablette : un bandeau en bas, pour la navigation et le lecteur. La colonne de boutons
  // à droite de la console ne s'affiche plus que sur demande ; sur téléphone, rien ne change.
  const wide = useConsoleLayout();
  useWakeLock();
  const macroColumn = useStore(state => state.consoleMacros);
  const besideConsole = !wide || macroColumn;
  // Sur tablette, Applications, Scènes et Réglages sont des pages : elles prennent la place
  // de la vue, entre la barre du haut et le bandeau. Le panneau d'un lien s'ancre sous la baie.
  const page = useStore(currentPage);
  const fullPage = wide && (page === "apps" || page === "scenes" || page === "settings");
  const windowOpen = useStore(state => !wide && (state.sheet !== null || state.linkSheet !== null || state.settings.open || state.apps));
  useBodyFlags(screen, reordering, iconStroke);
  useTheme();
  useMotionFlag(calm);
  usePressSpread(!calm);
  useSlipCancel();
  useMacroSafety(blocked);

  // Plus aucune macro alors que leur onglet ou leur pavé est ouvert : retour à la console.
  // Tant que le serveur n'a rien dit, on ne conclut pas : le pavé retenu doit survivre au démarrage.
  useEffect(() => {
    if (macroCount !== 0) return;
    if (getState().tab === "macros") selectTab("strips");
    // Sur tablette, le pavé vide reste affichable : c'est de là qu'on crée le premier bouton.
    if (getState().screen === "pad" && !wide) setScreen("console");
  }, [macroCount, wide]);

  return (
    <>
      {skin === "glass" && <GlassBackdrop />}
      <div className="stage">
        <TopBar />
        <Messages />
        {/* Une fenêtre ouverte affiche elle-même les messages brefs, pour qu'ils restent visibles. */}
        {!windowOpen && <Toast />}
        <ReorderBar />
        {/* La page, et à sa droite sur tablette la rubrique des réglages ouverte à côté d'elle. */}
        <div className="stage-row">
        <div className="stage-col">
        {/* La vue, et à sa droite sur tablette le détail de la voie choisie. */}
        <div className="stage-body" hidden={fullPage}>
          {/* Réglages bloqués : la console entière ne répond plus, macros comprises. */}
          <main ref={main} className={classes(screen === "patch" && "is-patch", screen === "pad" && "is-pad") || undefined} hidden={fullPage} inert={blocked}>
            <Patch />
            <div id="mixer" className="mixer">
              <Scale />
              <PinnedChannel />
              <Bank bank="strips" />
              <Bank bank="buses" />
            </div>
            {besideConsole && <Splitter container={main} />}
            {(besideConsole || screen === "pad") && <MacroPanel />}
          </main>
          <ChannelSheet />
        </div>
        <LinkSheet />
        <AppsSheet />
        {wide && <ScenesPage />}
        <Settings />
        </div>
        {wide && <SettingsSide />}
        </div>
        {wide && <PlayerStrip />}
      </div>
      <ChannelMenu />
      {!calm && <ClickSpark page className="sparks" match={SPARK_TARGETS} disabled={arranging || blocked} sparkSize={12} sparkRadius={30} sparkCount={8} sparkWidth={2.5} duration={450} />}
      <RestScreen />
    </>
  );
}
