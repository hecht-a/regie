import { useEffect, useRef, useState, type FormEvent } from "react";
import { getJSON, post } from "../api";
import { classes, displayName, formatGain, formatNumber, GAIN_MAX, GAIN_MIN, originalName, roundGain } from "../lib/format";
import { insertsOf, isPosition } from "../lib/inserts";
import { nudgeGain, toggle, toggleRoute } from "../mixer";
import { useStore } from "../store";
import { TARGETS, type Bank, type Channel, type Device, type MixerState } from "../types";
import { useConsoleLayout } from "../hooks/useMediaQuery";
import { closeSheet, notify, report, setPinned, showToast } from "../ui";
import { Dialog } from "./Dialog";
import { EqEditor } from "./EqEditor";
import { ChannelName, Glyph, IconMark } from "./Glyph";
import { IconPicker } from "./IconPicker";
import { ChannelEffects, Inserts, Presets, useOpened } from "./LinkSheet";
import { Swatches } from "./Swatches";

const GAIN_STEP = 0.5;
const COLOR_SEND_DELAY_MS = 200;   // le sélecteur de couleur émet en continu pendant qu'on y glisse
const NAME_MAX = 24;
const DRIVER_NAMES: Record<string, string> = { wdm: "WDM", mme: "MME", ks: "KS", asio: "ASIO" };
const SHOW_SELECTED_MS = 150;      // le temps que la console prenne sa nouvelle largeur
const NO_ROUTES: string[] = [];

interface ChannelProps {
  bank: Bank;
  index: number;
  channel: Channel;
}

// Niveau d'une voie : un demi-dB par appui, ou une valeur exacte tapée au clavier en
// touchant le niveau affiché.
function GainField({ bank, index, channel }: ChannelProps) {
  const [typed, setTyped] = useState<string | null>(null);   // null : pas de saisie en cours
  if (typed === null) {
    return (
      <div className="sheet-gain">
        <button type="button" data-step={-GAIN_STEP} aria-label="Baisser de 0,5 dB" onClick={() => nudgeGain(bank, index, channel.gain - GAIN_STEP)}>−</button>
        <button
          type="button"
          id="sheet-gain"
          className="sheet-gain-value"
          aria-label={`Niveau : ${formatGain(channel.gain)}. Toucher pour taper une valeur`}
          onClick={() => setTyped(formatNumber(channel.gain))}
        >
          {formatGain(channel.gain)}
        </button>
        <button type="button" data-step={GAIN_STEP} aria-label="Monter de 0,5 dB" onClick={() => nudgeGain(bank, index, channel.gain + GAIN_STEP)}>+</button>
      </div>
    );
  }
  const negative = /^\s*[-−]/.test(typed);
  const apply = (event: FormEvent) => {
    event.preventDefault();
    // « −12,5 » comme « -12.5 » : le clavier français donne une virgule.
    const gain = Number(typed.trim().replace("−", "-").replace(",", "."));
    if (typed.trim() === "" || !Number.isFinite(gain) || gain < GAIN_MIN || gain > GAIN_MAX) {
      showToast(`Un niveau va de ${formatNumber(GAIN_MIN)} à ${formatNumber(GAIN_MAX)} dB`, "error");
      return;
    }
    nudgeGain(bank, index, roundGain(gain));
    setTyped(null);
  };
  return (
    <form className="sheet-gain" onSubmit={apply}>
      {/* Le pavé numérique d'un téléphone n'a pas de signe moins : ce bouton le pose ou l'enlève. */}
      <button type="button" id="sheet-gain-sign" aria-label="Changer de signe" onClick={() => setTyped(negative ? typed.replace(/^\s*[-−]/, "") : `−${typed.replace(/^\s*\+/, "")}`)}>±</button>
      <input
        id="sheet-gain-input"
        type="text"
        inputMode="decimal"
        autoComplete="off"
        enterKeyHint="done"
        aria-label="Niveau en dB"
        autoFocus
        value={typed}
        onFocus={event => event.currentTarget.select()}
        onChange={event => setTyped(event.target.value)}
        onKeyDown={event => {
          if (event.key !== "Escape") return;
          event.stopPropagation();   // Échap annule la saisie, pas le panneau
          event.preventDefault();
          setTyped(null);
        }}
      />
      <button type="submit" id="sheet-gain-apply" aria-label="Appliquer ce niveau">OK</button>
    </form>
  );
}

// ───────────── Périphérique d'une voie matérielle ─────────────

const deviceKey = (device: Device) => `${device.driver}:${device.name}`;

// Le périphérique sur lequel la voie est branchée, et de quoi en changer : la liste est
// celle que Voicemeeter donne sur le PC, demandée à l'ouverture.
export function DeviceField({ bank, index, channel, idPrefix = "sheet-device" }: ChannelProps & { idPrefix?: string }) {
  const target = TARGETS[bank];
  const [devices, setDevices] = useState<Device[] | null>(null);   // null : liste fermée
  const [loading, setLoading] = useState(false);
  const [chosen, setChosen] = useState("");                        // clé du périphérique choisi ; vide : aucun
  const open = () => {
    setLoading(true);
    getJSON<{ devices: Device[] }>(`/api/devices?target=${target}&index=${index}`)
      .then(({ devices: found }) => {
        const current = found.find(device => device.name === channel.device);
        setChosen(current ? deviceKey(current) : "");
        setDevices(found);
      })
      .catch(report)
      .finally(() => setLoading(false));
  };
  if (devices === null) {
    return (
      <div className="sheet-device">
        <span className="sheet-device-current">
          <small>Périphérique</small>
          <strong id={`${idPrefix}-name`}>{channel.device || "Aucun"}</strong>
        </span>
        <button type="button" id={`${idPrefix}-change`} data-action="change" className="sheet-action" disabled={loading} onClick={open}>{loading ? "Lecture…" : "Changer"}</button>
      </div>
    );
  }
  const apply = (event: FormEvent) => {
    event.preventDefault();
    const device = devices.find(candidate => deviceKey(candidate) === chosen);
    post("/api/device", { target, index, driver: device?.driver ?? "", name: device?.name ?? "" })
      .then(() => {
        setDevices(null);
        showToast(`Périphérique de ${displayName(channel)} : ${device?.name ?? "aucun"}`);
      })
      .catch(report);
  };
  const drivers = [...new Set(devices.map(device => device.driver))];
  return (
    <form className="sheet-device" data-open="true" onSubmit={apply}>
      <select id={idPrefix} aria-label="Périphérique de la voie" value={chosen} onChange={event => setChosen(event.target.value)}>
        <option value="">Aucun périphérique</option>
        {drivers.map(driver => (
          <optgroup key={driver} label={DRIVER_NAMES[driver] ?? driver}>
            {devices.filter(device => device.driver === driver).map(device => <option key={deviceKey(device)} value={deviceKey(device)}>{device.name}</option>)}
          </optgroup>
        ))}
      </select>
      <button type="submit" id={`${idPrefix}-apply`} data-action="plug" className="sheet-action">Brancher</button>
      <button type="button" id={`${idPrefix}-cancel`} data-action="cancel" className="sheet-action" onClick={() => setDevices(null)}>Annuler</button>
      <p className="sheet-hint">Le même périphérique apparaît sous plusieurs pilotes : WDM est le plus courant. Le son de la voie se coupe un instant au changement.</p>
    </form>
  );
}

// Nom et icône d'une voie. Le nom est celui de Voicemeeter : il change aussi sur le PC ;
// l'icône, elle, n'existe que dans Régie.
function NameForm({ bank, index, channel }: ChannelProps) {
  const [label, setLabel] = useState(channel.label);
  const [icon, setIcon] = useState(channel.icon ?? "");
  const [picking, setPicking] = useState(false);
  const changed = label.trim() !== channel.label || icon.trim() !== (channel.icon ?? "");
  const save = (event: FormEvent) => {
    event.preventDefault();
    post("/api/name", { target: TARGETS[bank], index, label: label.trim(), icon: icon.trim() })
      .then(notify(label.trim() ? `Voie renommée « ${label.trim()} »` : "Voie rendue à son nom d'origine"))
      .catch(report);
  };
  return (
    <form id="sheet-name-form" className="sheet-name-form" onSubmit={save}>
      <button type="button" id="sheet-icon" className="sheet-icon" aria-label="Icône de la voie" data-empty={!icon.trim()} onClick={() => setPicking(true)}>
        {icon.trim() ? <IconMark value={icon.trim()} /> : "+"}
      </button>
      <input id="sheet-label" type="text" maxLength={NAME_MAX} autoComplete="off" enterKeyHint="done" placeholder={channel.name} aria-label="Nom de la voie" value={label} onChange={event => setLabel(event.target.value)} />
      <button type="submit" id="sheet-rename" className="sheet-action" disabled={!changed}>Renommer</button>
      {picking && (
        <IconPicker
          title="Icône de la voie"
          hint="Elle précède le nom de la voie. Toucher l'icône choisie la retire ; « Renommer » enregistre le choix."
          icon={icon}
          onIcon={setIcon}
          onClose={() => setPicking(false)}
        />
      )}
    </form>
  );
}

// ───────────── Morceaux communs au téléphone et à la tablette ─────────────

function Toggles({ bank, index, channel }: ChannelProps) {
  return (
    <div className="sheet-toggles">
      <button type="button" id="sheet-mute" className="toggle mute" aria-pressed={channel.mute} onClick={() => toggle(bank, index, "mute")}>Mute</button>
      {bank === "strips" && (
        <button type="button" id="sheet-solo" className="toggle solo" aria-pressed={channel.solo} onClick={() => toggle(bank, index, "solo")}>Solo</button>
      )}
    </div>
  );
}

// Les sorties vers lesquelles une entrée est envoyée.
function Routes({ index, channel }: { index: number; channel: Channel }) {
  const buses = useStore(state => state.view.buses);
  const routes = useStore(state => state.server?.routes) ?? NO_ROUTES;
  return (
    <section id="sheet-routing" aria-labelledby="sheet-routing-title">
      <h3 id="sheet-routing-title">Envoyer vers</h3>
      <div id="sheet-routes" className="sheet-routes">
        {routes.map((route, routeIndex) => {
          const enabled = Boolean(channel.routes?.[routeIndex]);
          return (
            <button
              key={route}
              type="button"
              className={classes("toggle route", route.startsWith("B") && "is-virtual")}
              aria-pressed={enabled}
              // Une sortie masquée n'est proposée que si la voie y est déjà envoyée.
              hidden={Boolean(buses[routeIndex]?.hidden) && !enabled}
              onClick={() => toggleRoute(index, routeIndex)}
            >
              <strong>{route}</strong>
              <span>{buses[routeIndex]?.label ?? ""}</span>
            </button>
          );
        })}
      </div>
    </section>
  );
}

// Les entrées qui arrivent dans une sortie : le même lien, vu de l'autre bout.
function Sources({ index }: { index: number }) {
  const strips = useStore(state => state.view.strips);
  return (
    <section id="sheet-sourcing" aria-labelledby="sheet-sourcing-title">
      <h3 id="sheet-sourcing-title">Ce qui y arrive</h3>
      <div id="sheet-sources" className="sheet-routes">
        {strips.map((strip, stripIndex) => {
          const enabled = Boolean(strip.routes?.[index]);
          return (
            <button
              key={stripIndex}
              type="button"
              className="toggle route"
              aria-pressed={enabled}
              // Une entrée masquée n'est proposée que si elle arrive déjà ici.
              hidden={Boolean(strip.hidden) && !enabled}
              onClick={() => toggleRoute(stripIndex, index)}
            >
              <strong>{displayName(strip)}</strong>
              <span>{strip.label ? originalName(strip) : ""}</span>
            </button>
          );
        })}
      </div>
    </section>
  );
}

// La couleur d'une voie est partagée par tous les appareils : elle s'affiche au retour du
// serveur. Seule la teinte où le sélecteur s'arrête part vers lui.
export function ColorField({ bank, index, channel, id = "sheet-swatches" }: ChannelProps & { id?: string }) {
  const sendTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const pickColor = (color: string, sliding: boolean) => {
    clearTimeout(sendTimer.current);
    sendTimer.current = setTimeout(() => {
      post("/api/color", { target: TARGETS[bank], index, color }).catch(report);
    }, sliding ? COLOR_SEND_DELAY_MS : 0);
  };
  return <Swatches id={id} label="Couleur de la voie" value={channel.color ?? ""} onPick={pickColor} />;
}

// ───────────── Tablette : panneau latéral à rubriques ─────────────

type Rubric = "sound" | "routes" | "position" | "look";

export const isPhysical = (channel: Channel) => channel.group === "in" || channel.group === "out";
const kindOf = (bank: Bank, channel: Channel) => `${bank === "strips" ? "entrée" : "sortie"} ${isPhysical(channel) ? "matérielle" : "virtuelle"}`;

interface RubricsProps extends ChannelProps {
  server: MixerState;
  shown: Rubric;
}

// Les rubriques d'une voie. Chacune reste dans la page : celle qu'on quitte garde sa saisie.
function Rubrics({ server, bank, index, channel, shown }: RubricsProps) {
  const opened = useOpened();
  const [editingEq, setEditingEq] = useState(false);   // l'égaliseur bande par bande, à la place des effets
  const isStrip = bank === "strips";
  return (
    <div className="side-body">
      <section data-sheet-panel="sound" role="tabpanel" hidden={shown !== "sound"}>
        {editingEq ? (
          <>
            <div className="side-eq-head">
              <h3>Égaliseur</h3>
              <button type="button" id="eq-back" className="sheet-action" onClick={() => setEditingEq(false)}>Retour</button>
            </div>
            <EqEditor bank={bank} index={index} onUnavailable={() => setEditingEq(false)} />
          </>
        ) : (
          <>
            <Presets server={server} bank={bank} index={index} channel={channel} />
            <h3>Effets de la voie</h3>
            <Inserts server={server} bank={bank} index={index} channel={channel} opened={opened} onEditEq={() => setEditingEq(true)} only="sound" />
          </>
        )}
      </section>
      <section data-sheet-panel="routes" role="tabpanel" hidden={shown !== "routes"}>
        {isStrip ? <Routes index={index} channel={channel} /> : <Sources index={index} />}
        {server.effects.length > 0 && (
          <>
            <h3>{isStrip ? "Envois vers les effets partagés" : "Retours des effets partagés"}</h3>
            {isStrip && !channel.sends
              ? <p className="link-note">Dans Voicemeeter, seules les entrées matérielles ont un envoi vers les effets partagés.</p>
              : <ChannelEffects server={server} side={isStrip ? "send" : "return"} index={index} channel={channel} />}
          </>
        )}
      </section>
      <section data-sheet-panel="position" role="tabpanel" hidden={shown !== "position"}>
        <Inserts server={server} bank={bank} index={index} channel={channel} opened={opened} onEditEq={() => setEditingEq(true)} only="position" />
      </section>
      <section data-sheet-panel="look" role="tabpanel" hidden={shown !== "look"}>
        {/* La clé repart d'une saisie vierge quand le nom change ailleurs. */}
        <NameForm key={`name:${channel.label}:${channel.icon ?? ""}`} bank={bank} index={index} channel={channel} />
        <h3>Couleur</h3>
        <ColorField bank={bank} index={index} channel={channel} />
      </section>
    </div>
  );
}

interface SideProps {
  sheet: { bank: Bank; index: number } | null;
  channel: Channel | undefined;
}

// Sur tablette, le détail d'une voie s'ouvre à droite de la console, qui reste à portée :
// toucher le nom d'une autre voie y passe directement.
function SidePanel({ sheet, channel }: SideProps) {
  const server = useStore(state => state.server);
  const blocked = useStore(state => state.stale || state.locked);
  const pinned = useStore(state => state.sheet !== null && state.pinned?.bank === state.sheet.bank && state.pinned.index === state.sheet.index);
  const [wanted, setWanted] = useState<Rubric>("sound");   // gardée d'une voie à l'autre

  // La console se resserre pour laisser sa place au panneau : la voie choisie reste en vue.
  useEffect(() => {
    if (!sheet) return;
    const timer = setTimeout(() => document.querySelector('.channel[data-selected="true"]')?.scrollIntoView({ block: "nearest", inline: "nearest" }), SHOW_SELECTED_MS);
    return () => clearTimeout(timer);
  }, [sheet]);

  const open = Boolean(sheet && channel && server);
  const hasPosition = sheet !== null && channel !== undefined && insertsOf(TARGETS[sheet.bank], channel).some(isPosition);
  const rubrics: [Rubric, string][] = [
    ["sound", "Son"],
    ["routes", sheet?.bank === "buses" ? "Entrées" : "Sorties"],
    ...(hasPosition ? [["position", "Position"] as [Rubric, string]] : []),
    ["look", "Apparence"],
  ];
  const shown = rubrics.some(([id]) => id === wanted) ? wanted : "sound";
  return (
    <aside id="sheet" className="sheet side" aria-labelledby="sheet-title" hidden={!open} inert={blocked}>
      {sheet && channel && server && (
        <>
          <header className="side-head">
            <div className="side-title">
              <h2 id="sheet-title"><ChannelName channel={channel} /></h2>
              {/* Une voie qui n'a pas été renommée porte déjà son nom d'origine en titre. */}
              <p id="sheet-name">{[originalName(channel), kindOf(sheet.bank, channel)].filter(Boolean).join(" · ")}</p>
            </div>
            <button
              type="button"
              id="sheet-pin"
              className="side-pin"
              aria-pressed={pinned}
              aria-label="Épingler à gauche de la console, sur cet appareil"
              onClick={() => setPinned(pinned ? null : { bank: sheet.bank, index: sheet.index })}
            >
              <Glyph name="pin" outline={!pinned} />
              {pinned ? "Épinglée" : "Épingler"}
            </button>
            <button type="button" id="sheet-close" className="icon-button" aria-label="Fermer" onClick={closeSheet}><Glyph name="x" /></button>
          </header>
          <div className="side-level">
            <GainField key={`gain:${sheet.bank}:${sheet.index}`} bank={sheet.bank} index={sheet.index} channel={channel} />
            <button type="button" id="sheet-zero" className="sheet-zero" aria-label="Remettre à 0 dB" onClick={() => nudgeGain(sheet.bank, sheet.index, 0)}>0 dB</button>
            <Toggles bank={sheet.bank} index={sheet.index} channel={channel} />
          </div>
          {isPhysical(channel) && <DeviceField key={`device:${sheet.bank}:${sheet.index}`} bank={sheet.bank} index={sheet.index} channel={channel} />}
          <div className="side-tabs" role="tablist" aria-label="Réglages de la voie">
            {rubrics.map(([id, caption]) => (
              <button key={id} type="button" role="tab" data-sheet-tab={id} aria-selected={id === shown} onClick={() => setWanted(id)}>{caption}</button>
            ))}
          </div>
          <Rubrics key={`${sheet.bank}:${sheet.index}`} server={server} bank={sheet.bank} index={sheet.index} channel={channel} shown={shown} />
        </>
      )}
    </aside>
  );
}

// ───────────── Détail d'une voie ─────────────

// Réglage fin du niveau, mute, solo, nom, couleur, périphérique et envois. Sur téléphone,
// une fenêtre ; sur tablette, un panneau à droite de la console, avec en plus les effets.
export function ChannelSheet() {
  const wide = useConsoleLayout();
  const sheet = useStore(state => state.sheet);
  const channel = useStore(state => (state.sheet ? state.view[state.sheet.bank][state.sheet.index] : undefined));
  const hidden = useStore(state => (state.sheet ? state.server?.[state.sheet.bank][state.sheet.index]?.hidden : false));

  // Une voie masquée depuis un autre appareil n'a plus de panneau.
  useEffect(() => {
    if (hidden) closeSheet();
  }, [hidden]);

  if (wide) return <SidePanel sheet={sheet} channel={channel} />;
  return (
    <Dialog id="sheet" className="sheet" labelledBy="sheet-title" open={Boolean(sheet && channel)} onClose={closeSheet}>
      <header className="sheet-head">
        <div>
          <h2 id="sheet-title">{channel && <ChannelName channel={channel} />}</h2>
          <p id="sheet-name">{channel && originalName(channel)}</p>
        </div>
        <button type="button" id="sheet-close" className="sheet-close" aria-label="Fermer" onClick={closeSheet}>Fermer</button>
      </header>
      {sheet && channel && (
        <>
          {/* La clé repart d'une saisie vierge quand le panneau change de voie ou que le nom change ailleurs. */}
          <NameForm key={`name:${sheet.bank}:${sheet.index}:${channel.label}:${channel.icon ?? ""}`} bank={sheet.bank} index={sheet.index} channel={channel} />
          <GainField key={`gain:${sheet.bank}:${sheet.index}`} bank={sheet.bank} index={sheet.index} channel={channel} />
          <button type="button" id="sheet-zero" className="sheet-zero" onClick={() => nudgeGain(sheet.bank, sheet.index, 0)}>Remettre à 0 dB</button>
          <ColorField bank={sheet.bank} index={sheet.index} channel={channel} />
          <Toggles bank={sheet.bank} index={sheet.index} channel={channel} />
          {isPhysical(channel) && <DeviceField key={`device:${sheet.bank}:${sheet.index}`} bank={sheet.bank} index={sheet.index} channel={channel} />}
          {sheet.bank === "strips" && <Routes index={sheet.index} channel={channel} />}
        </>
      )}
    </Dialog>
  );
}
