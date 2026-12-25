import { useEffect, useRef, useState, type CSSProperties, type MouseEvent } from "react";
import { post } from "../api";
import { useSecondTap } from "../hooks/useSecondTap";
import { displayName } from "../lib/format";
import { toggle } from "../mixer";
import { useStore, type ShownTab } from "../store";
import { BANK_CAPTIONS } from "../types";
import { notify, openApps, openSettings, report, selectTab, setLocked, setScreen, showToast } from "../ui";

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
  return (
    <button type="button" className="scene" data-armed={armed} onClick={recall}>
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

// État de la connexion, et charge du PC quand il la mesure (sur tablette).
function Status() {
  const status = useStore(state => state.status);
  const system = useStore(state => state.system);
  return (
    <div className="status-zone">
      {system && (
        <span id="system" className="system" data-busy={system.cpu >= SYSTEM_BUSY || system.memory >= SYSTEM_BUSY} title="Processeur et mémoire du PC">
          PC {system.cpu} % · mém. {system.memory} %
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
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M8 11V8a4 4 0 0 1 8 0v3" />
        <rect x="5" y="11" width="14" height="9" rx="2" />
      </svg>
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
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <rect x="4" y="4" width="6.5" height="6.5" rx="1.5" /><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.5" />
          <rect x="4" y="13.5" width="6.5" height="6.5" rx="1.5" /><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.5" />
        </svg>
      </button>
      <button
        type="button"
        id="patch-toggle"
        className="icon-button"
        aria-pressed={screen === "patch"}
        aria-label="Routage des entrées vers les effets et les sorties"
        onClick={() => setScreen(screen === "patch" ? "console" : "patch")}
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M7 7c6 0 4 10 10 10" />
          <circle cx="5" cy="7" r="2.5" /><circle cx="19" cy="17" r="2.5" />
        </svg>
      </button>
      <button type="button" id="apps-open" className="icon-button" aria-label="Volume des applications du PC" disabled={blocked} onClick={openApps}>
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M4 9.5h3.5L12 6v12l-4.5-3.5H4z" />
          <path d="M15.5 9.5a3.5 3.5 0 0 1 0 5M18 7a7 7 0 0 1 0 10" />
        </svg>
      </button>
      <LockButton />
      <button type="button" id="settings-open" className="icon-button" aria-label="Réglages" disabled={blocked} onClick={() => openSettings()}>
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M3 7h9m6 0h3M3 12h3m6 0h9M3 17h11m6 0h1" />
          <circle cx="15" cy="7" r="2.5" /><circle cx="9" cy="12" r="2.5" /><circle cx="17" cy="17" r="2.5" />
        </svg>
      </button>
    </div>
  );
}

// Barre du haut : scènes, onglets, alerte de solo, état de la connexion et actions.
export function TopBar() {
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
