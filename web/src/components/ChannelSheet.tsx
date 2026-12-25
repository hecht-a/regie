import { useEffect, useRef, useState, type FormEvent } from "react";
import { post } from "../api";
import { classes, displayName, formatGain, formatNumber, GAIN_MAX, GAIN_MIN, originalName, roundGain } from "../lib/format";
import { nudgeGain, toggle, toggleRoute } from "../mixer";
import { useStore } from "../store";
import { TARGETS, type Bank, type Channel } from "../types";
import { closeSheet, notify, report, showToast } from "../ui";
import { Dialog } from "./Dialog";
import { Swatches } from "./Swatches";

const GAIN_STEP = 0.5;
const COLOR_SEND_DELAY_MS = 200;   // le sélecteur de couleur émet en continu pendant qu'on y glisse
const NAME_MAX = 24;
const ICON_MAX = 8;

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

// Nom et émoji d'une voie. Le nom est celui de Voicemeeter : il change aussi sur le PC.
function NameForm({ bank, index, channel }: ChannelProps) {
  const [label, setLabel] = useState(channel.label);
  const [icon, setIcon] = useState(channel.icon ?? "");
  const changed = label.trim() !== channel.label || icon.trim() !== (channel.icon ?? "");
  const save = (event: FormEvent) => {
    event.preventDefault();
    post("/api/name", { target: TARGETS[bank], index, label: label.trim(), icon: icon.trim() })
      .then(notify(label.trim() ? `Voie renommée « ${label.trim()} »` : "Voie rendue à son nom d'origine"))
      .catch(report);
  };
  return (
    <form id="sheet-name-form" className="sheet-name-form" onSubmit={save}>
      <input id="sheet-icon" type="text" maxLength={ICON_MAX} autoComplete="off" placeholder="😀" aria-label="Émoji de la voie" value={icon} onChange={event => setIcon(event.target.value)} />
      <input id="sheet-label" type="text" maxLength={NAME_MAX} autoComplete="off" enterKeyHint="done" placeholder={channel.name} aria-label="Nom de la voie" value={label} onChange={event => setLabel(event.target.value)} />
      <button type="submit" id="sheet-rename" className="sheet-action" disabled={!changed}>Renommer</button>
    </form>
  );
}

// Panneau de détail d'une voie : réglage fin du gain, couleur, mute, solo et envois.
export function ChannelSheet() {
  const sheet = useStore(state => state.sheet);
  const channel = useStore(state => (state.sheet ? state.view[state.sheet.bank][state.sheet.index] : undefined));
  const hidden = useStore(state => (state.sheet ? state.server?.[state.sheet.bank][state.sheet.index]?.hidden : false));
  const buses = useStore(state => state.view.buses);
  const routes = useStore(state => state.server?.routes) ?? [];
  const sendTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  // Une voie masquée depuis un autre appareil n'a plus de panneau.
  useEffect(() => {
    if (hidden) closeSheet();
  }, [hidden]);

  const isStrip = sheet?.bank === "strips";
  const pickColor = (color: string, sliding: boolean) => {
    if (!sheet) return;
    const { bank, index } = sheet;
    // Seule la teinte où le sélecteur s'arrête part vers le serveur. La couleur est
    // partagée par tous les appareils : elle s'affiche au retour du serveur.
    clearTimeout(sendTimer.current);
    sendTimer.current = setTimeout(() => {
      post("/api/color", { target: TARGETS[bank], index, color }).catch(report);
    }, sliding ? COLOR_SEND_DELAY_MS : 0);
  };

  return (
    <Dialog id="sheet" className="sheet" labelledBy="sheet-title" open={Boolean(sheet && channel)} onClose={closeSheet}>
      <header className="sheet-head">
        <div>
          <h2 id="sheet-title">{channel && displayName(channel)}</h2>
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
          <Swatches id="sheet-swatches" label="Couleur de la voie" value={channel.color ?? ""} onPick={pickColor} />
          <div className="sheet-toggles">
            <button type="button" id="sheet-mute" className="toggle mute" aria-pressed={channel.mute} onClick={() => toggle(sheet.bank, sheet.index, "mute")}>Mute</button>
            {isStrip && (
              <button type="button" id="sheet-solo" className="toggle solo" aria-pressed={channel.solo} onClick={() => toggle(sheet.bank, sheet.index, "solo")}>Solo</button>
            )}
          </div>
          {isStrip && (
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
                      onClick={() => toggleRoute(sheet.index, routeIndex)}
                    >
                      <strong>{route}</strong>
                      <span>{buses[routeIndex]?.label ?? ""}</span>
                    </button>
                  );
                })}
              </div>
            </section>
          )}
        </>
      )}
    </Dialog>
  );
}
