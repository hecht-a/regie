import { useEffect, useRef, useState, type CSSProperties, type MouseEvent } from "react";
import { post } from "../api";
import { useConsoleLayout } from "../hooks/useMediaQuery";
import { useSecondTap } from "../hooks/useSecondTap";
import { displayName } from "../lib/format";
import { Glyph } from "./Glyph";
import { toggle } from "../mixer";
import { currentPage, useStore, type Page, type ShownTab } from "../store";
import { BANK_CAPTIONS } from "../types";
import { notify, openApps, openSettings, report, selectTab, setLocked, setResting, setScreen, showToast } from "../ui";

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

const PAGE_TITLES: Record<Page, string> = { console: "Console", pad: "Boutons", patch: "Liens", apps: "Applications", scenes: "Scènes", settings: "Réglages" };

// Barre du haut de la tablette : la page affichée, la scène en cours, l'état du PC. La
// navigation est dans le rail, à gauche.
function WideBar() {
  const page = useStore(currentPage);
  return (
    <header className="top top-wide">
      <h1 id="page-title">{PAGE_TITLES[page]}</h1>
      <SceneMenu />
      <SoloAlert />
      <Status />
      <div className="top-actions">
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
