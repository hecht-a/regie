import { useEffect, useRef, useState, type CSSProperties, type MouseEvent } from "react";
import { post } from "../api";
import { useConsoleLayout } from "../hooks/useMediaQuery";
import { useSecondTap } from "../hooks/useSecondTap";
import { displayName } from "../lib/format";
import { glide } from "../lib/transition";
import { Glyph } from "./Glyph";
import { isMixPage } from "./NavTabs";
import { Search } from "./Search";
import { toggle } from "../mixer";
import { currentPage, isSideTab, useStore, type LibraryView, type Page, type ShownTab } from "../store";
import { BANK_CAPTIONS } from "../types";
import { closeSettings, leavePages, notify, openApps, openScenes, openSettings, report, selectTab, setLocked, setResting, setScreen, showScreen, showToast } from "../ui";

const UNLOCK_HOLD_MS = 800;   // durée d'appui sur le cadenas pour déverrouiller

const TABS: { tab: ShownTab; label: string }[] = [
  { tab: "strips", label: BANK_CAPTIONS.strips },
  { tab: "buses", label: BANK_CAPTIONS.buses },
  { tab: "macros", label: "Macros" },
];

// Les réglages sont bloqués quand l'affichage est périmé ou l'écran verrouillé.
const useBlocked = () => useStore(state => state.stale || state.locked);
const useHasMacros = () => useStore(state => (state.server?.macros.length ?? 0) > 0);

function SceneButton({ name }: { name: string }) {
  // Un rappel change tout le mixeur : il faut un second appui pour le confirmer.
  const [armed, confirm] = useSecondTap();
  const recall = () => {
    if (!confirm()) return;
    post("/api/scenes/apply", { name }).then(notify(`Scène « ${name} » rappelée`)).catch(report);
  };
  // La dernière scène rappelée : c'est elle que regardent les boutons conditionnels.
  const active = useStore(state => state.server?.activeScene === name);
  return (
    <button type="button" className="scene" data-armed={armed} aria-current={active ? "true" : undefined} onClick={recall}>
      {armed ? `Rappeler ${name} ?` : name}
    </button>
  );
}

function Scenes() {
  const scenes = useStore(state => state.server?.scenes) ?? [];
  const blocked = useBlocked();
  return (
    <div id="scenes" className="scenes" role="group" aria-label="Scènes" inert={blocked}>
      {scenes.map(name => <SceneButton key={name} name={name} />)}
    </div>
  );
}

// Sur tablette, les scènes tiennent dans un menu : la pastille dit celle en cours. L'ouvrir
// est déjà un premier appui : dans le menu, un seul suffit pour rappeler une scène.
function SceneMenu() {
  const scenes = useStore(state => state.server?.scenes) ?? [];
  const active = useStore(state => state.server?.activeScene) ?? "";
  const blocked = useBlocked();
  const [open, setOpen] = useState(false);
  const menu = useRef<HTMLDivElement>(null);

  // Un appui ailleurs, ou Échap, referme le menu.
  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && !menu.current?.contains(event.target)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => { if (event.key === "Escape") setOpen(false); };
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);

  const recall = (name: string) => {
    setOpen(false);
    post("/api/scenes/apply", { name }).then(notify(`Scène « ${name} » rappelée`)).catch(report);
  };
  return (
    <div ref={menu} className="scene-menu" hidden={scenes.length === 0} inert={blocked}>
      <button type="button" id="scene-menu" className="scene-pill" aria-haspopup="menu" aria-expanded={open} aria-controls="scenes" onClick={() => setOpen(!open)}>
        <Glyph name="layers" />
        <small>Scène</small>
        <strong>{active || "Aucune"}</strong>
        <Glyph name="chevron-down" />
      </button>
      <div id="scenes" className="scene-list" role="menu" aria-label="Scènes" hidden={!open}>
        {scenes.map(name => (
          <button key={name} type="button" role="menuitemradio" className="scene" aria-checked={name === active} aria-current={name === active ? "true" : undefined} onClick={() => recall(name)}>{name}</button>
        ))}
      </div>
    </div>
  );
}

// Sur téléphone, les onglets choisissent la banque affichée.
function Tabs() {
  const shown = useStore(state => state.tab);
  const hasMacros = useHasMacros();
  return (
    <div className="tabs" role="tablist" aria-label="Voies affichées">
      {TABS.map(({ tab, label }) => (
        <button
          key={tab}
          type="button"
          role="tab"
          id={`tab-${tab}`}
          data-tab={tab}
          aria-controls={tab}
          aria-selected={shown === tab}
          hidden={tab === "macros" && !hasMacros}
          onClick={() => selectTab(tab)}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

// Un solo oublié coupe les autres entrées : on le signale, avec de quoi l'annuler.
function SoloAlert() {
  const strips = useStore(state => state.view.strips);
  const blocked = useBlocked();
  // Les voies masquées comptent aussi : un solo invisible est le plus trompeur.
  const soloed = strips.flatMap((channel, index) => (channel.solo ? [index] : []));
  const names = soloed.map(index => displayName(strips[index])).join(", ");
  return (
    <button
      type="button"
      id="solo-alert"
      className="solo-alert"
      aria-label={`Solo actif sur ${names} : désactiver`}
      title={names}
      disabled={blocked}
      hidden={soloed.length === 0}
      onClick={() => {
        for (const index of soloed) toggle("strips", index, "solo");
      }}
    >
      Solo actif · désactiver
    </button>
  );
}

const SYSTEM_BUSY = 90;   // au-delà, le PC peine : la mesure passe à l'orange

function Gauge({ label, value }: { label: string; value: number }) {
  return (
    <span className="gauge">
      {label}
      <span className="gauge-bar" style={{ "--share": Math.min(value, 100) / 100 } as CSSProperties} />
      <b>{value} %</b>
    </span>
  );
}

// État de la connexion, et charge du PC quand il la mesure (sur tablette).
function Status() {
  const status = useStore(state => state.status);
  const system = useStore(state => state.system);
  return (
    <div className="status-zone">
      {system && (
        <span id="system" className="system" data-busy={system.cpu >= SYSTEM_BUSY || system.memory >= SYSTEM_BUSY} title="Processeur et mémoire du PC">
          <Gauge label="Processeur" value={system.cpu} />
          <Gauge label="Mémoire" value={system.memory} />
        </span>
      )}
      <span id="status" className="status" role="status" data-state={status.state}>{status.text}</span>
    </div>
  );
}

// Verrou : un appui verrouille, un appui maintenu déverrouille (la barre montre l'attente).
function LockButton() {
  const locked = useStore(state => state.locked);
  const [holding, setHolding] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const hold = useRef<ReturnType<typeof setTimeout>>(undefined);
  const justUnlocked = useRef(false);

  useEffect(() => () => clearTimeout(hold.current), []);

  // Tant que l'écran est verrouillé, toucher ailleurs que le cadenas rappelle comment
  // en sortir. L'écoute se fait en capture sur le document, pour ne manquer aucun appui.
  useEffect(() => {
    if (!locked) return;
    const remind = (event: PointerEvent) => {
      if (event.target instanceof Node && button.current?.contains(event.target)) return;
      showToast("Écran verrouillé : maintiens le cadenas pour déverrouiller.");
    };
    document.addEventListener("pointerdown", remind, true);
    return () => document.removeEventListener("pointerdown", remind, true);
  }, [locked]);

  const stopHolding = () => {
    clearTimeout(hold.current);
    setHolding(false);
  };
  const startHolding = () => {
    if (!locked) return;
    clearTimeout(hold.current);
    setHolding(true);
    hold.current = setTimeout(() => {
      stopHolding();
      justUnlocked.current = true;
      setLocked(false);
    }, UNLOCK_HOLD_MS);
  };
  const press = (event: MouseEvent) => {
    if (justUnlocked.current) {   // le relâchement qui suit un déverrouillage ne doit pas reverrouiller
      justUnlocked.current = false;
      return;
    }
    const fromKeyboard = event.detail === 0;   // le maintien ne protège que des appuis tactiles
    if (!locked) setLocked(true);
    else if (fromKeyboard) setLocked(false);
  };

  return (
    <button
      ref={button}
      type="button"
      id="lock"
      className="icon-button lock"
      aria-pressed={locked}
      aria-label={locked ? "Déverrouiller l'écran (appui maintenu)" : "Verrouiller l'écran"}
      data-holding={holding}
      style={{ "--unlock-hold": `${UNLOCK_HOLD_MS}ms` } as CSSProperties}
      onPointerDown={startHolding}
      onPointerUp={stopHolding}
      onPointerCancel={stopHolding}
      onPointerLeave={stopHolding}
      onClick={press}
    >
      <Glyph name="lock" outline={!locked} />
    </button>
  );
}

// Trois vues se partagent l'écran : chaque bouton ouvre la sienne, ou ramène à la console.
function Actions() {
  const screen = useStore(state => state.screen);
  const hasMacros = useHasMacros();
  const blocked = useBlocked();
  return (
    <div className="top-actions">
      <button
        type="button"
        id="pad-toggle"
        className="icon-button"
        aria-pressed={screen === "pad"}
        aria-label="Boutons macro en plein écran"
        hidden={!hasMacros}
        onClick={() => setScreen(screen === "pad" ? "console" : "pad")}
      >
        <Glyph name="grid" outline={screen !== "pad"} />
      </button>
      <button
        type="button"
        id="patch-toggle"
        className="icon-button"
        aria-pressed={screen === "patch"}
        aria-label="Routage des entrées vers les effets et les sorties"
        onClick={() => setScreen(screen === "patch" ? "console" : "patch")}
      >
        <Glyph name="link" />
      </button>
      <button type="button" id="apps-open" className="icon-button" aria-label="Volume des applications du PC" disabled={blocked} onClick={openApps}>
        <Glyph name="volume" outline />
      </button>
      <LockButton />
      <button type="button" id="settings-open" className="icon-button" aria-label="Réglages" disabled={blocked} onClick={() => openSettings()}>
        <Glyph name="sliders" outline />
      </button>
    </div>
  );
}

// Le titre est celui de l'onglet : la console, les liens et les applications sont trois vues du mixage.
const PAGE_TITLES: Record<Page, string> = { console: "Mixage", pad: "Pavé", patch: "Mixage", apps: "Mixage", scenes: "Bibliothèque", settings: "Régie" };

// Les trois vues du mixage. Un second appui sur « Câblage » ou « Applis » ramène aux faders,
// comme le faisait leur bouton dans l'ancienne navigation.
function MixViews({ page }: { page: Page }) {
  const blocked = useBlocked();
  const view = (target: Page, open: () => void) => () => glide(page === target ? () => showScreen("console") : open);
  return (
    <div id="mix-views" className="mix-views" role="group" aria-label="Vues du mixage">
      <button type="button" id="nav-console" aria-pressed={page === "console"} onClick={view("console", () => showScreen("console"))}>Faders</button>
      <button type="button" id="patch-toggle" aria-pressed={page === "patch"} onClick={view("patch", () => showScreen("patch"))}>Câblage</button>
      <button type="button" id="apps-open" aria-pressed={page === "apps"} disabled={blocked} onClick={view("apps", openApps)}>Applis</button>
    </div>
  );
}

// Les trois volets de la bibliothèque.
const LIBRARY_VIEWS: { view: LibraryView; id: string; label: string }[] = [
  { view: "scenes", id: "lib-scenes", label: "Scènes" },
  { view: "presets", id: "lib-presets", label: "Effets préfaits" },
  { view: "devices", id: "lib-devices", label: "Périphériques" },
];

function LibraryViews() {
  const shown = useStore(state => state.library);
  return (
    <div id="library-views" className="mix-views" role="group" aria-label="Volets de la bibliothèque">
      {LIBRARY_VIEWS.map(({ view, id, label }) => <button key={view} type="button" id={id} aria-pressed={shown === view} onClick={() => openScenes(view)}>{label}</button>)}
    </div>
  );
}

// Près de la console : quelles voies elle montre, et dans quel ordre. La rubrique s'ouvre à côté.
function ShownChannels() {
  const blocked = useBlocked();
  const open = useStore(state => state.settings.open && state.settings.tab === "channels");
  return (
    <button type="button" id="channels-open" className="top-tool" aria-pressed={open} disabled={blocked} onClick={() => (open ? closeSettings() : openSettings("channels"))}>
      <Glyph name="fader" outline={!open} />
      <span>Voies affichées</span>
    </button>
  );
}

// Le pinceau ouvre l'apparence à côté de la page ; la roue ouvre la page « Régie » (appairage,
// mise à jour, diagnostic, aide). Un second appui les referme.
function SettingsButtons({ page }: { page: Page }) {
  const blocked = useBlocked();
  const tab = useStore(state => state.settings.tab);
  const open = page === "settings";
  const look = useStore(state => state.settings.open && state.settings.tab === "interface");
  return (
    <>
      <button type="button" id="look-open" className="icon-button" aria-label="Apparence" aria-pressed={look} disabled={blocked} onClick={() => (look ? closeSettings() : openSettings("interface"))}>
        <Glyph name="brush" outline />
      </button>
      <button type="button" id="settings-open" className="icon-button" aria-label="Régie" aria-pressed={open} disabled={blocked} onClick={() => glide(open ? leavePages : () => openSettings(isSideTab(tab) ? "app" : undefined))}>
        <Glyph name="settings" outline={!open} />
      </button>
    </>
  );
}

// Barre du haut de la tablette : l'onglet affiché, la scène en cours, les vues du mixage,
// l'état du PC, puis la recherche, l'apparence, les réglages, le verrou et l'écran de repos. La navigation
// est dans le bandeau du bas.
function WideBar() {
  const page = useStore(currentPage);
  const mix = isMixPage(page);
  return (
    <header className="top top-wide" data-mix={mix || page === "scenes" || undefined} data-page={page}>
      <h1 id="page-title">{PAGE_TITLES[page]}</h1>
      <SceneMenu />
      {mix && <MixViews page={page} />}
      {page === "scenes" && <LibraryViews />}
      {page === "console" && <ShownChannels />}
      <SoloAlert />
      <Status />
      <div className="top-actions">
        <Search />
        <SettingsButtons page={page} />
        <LockButton />
        <button type="button" id="rest-open" className="icon-button" aria-label="Écran de repos" onClick={() => setResting(true)}>
          <Glyph name="moon" outline />
        </button>
      </div>
    </header>
  );
}

export function TopBar() {
  const wide = useConsoleLayout();
  return wide ? <WideBar /> : <PhoneBar />;
}

// Barre du haut du téléphone : scènes, onglets, alerte de solo, état de la connexion et actions.
function PhoneBar() {
  const title = useStore(state => state.server?.title);
  return (
    <header className="top">
      <h1 className="brand">Régie <span id="title" className="edition">{title}</span></h1>
      <Scenes />
      <Tabs />
      <SoloAlert />
      <Status />
      <Actions />
    </header>
  );
}
