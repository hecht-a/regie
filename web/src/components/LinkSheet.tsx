import { useEffect, useState, type ReactNode } from "react";
import { colorProps, stripColor } from "../lib/color";
import { GAIN_MAX, GAIN_MIN, displayName, formatGain, formatLevel } from "../lib/format";
import { formatControl, insertActive, insertsMissing, insertsOf, sharedEffects, type Insert, type InsertControl } from "../lib/inserts";
import { setControl, setEffectLevel, setRouteGain, switchEffectOn, toggleEffect, toggleRoute, type EffectSide } from "../mixer";
import { useStore } from "../store";
import { EFFECT_LEVEL_MAX, TARGETS, effectName, type Bank, type Channel, type LinkSelection, type MixerState } from "../types";
import { closeLinkSheet, showToast } from "../ui";
import { Dialog } from "./Dialog";

// Panneau de la vue des liens, ouvert en bas de l'écran pour laisser voir le lien choisi.
// Pour un lien, trois colonnes dans l'ordre du signal : l'entrée, le lien, la sortie. Chacune
// dit ce que ses réglages touchent d'autre, car Voicemeeter n'a pas d'effet propre à un
// lien : seul son niveau lui appartient. Pour une voie seule, ses effets et ses envois
// (entrée) ou ses retours (sortie).

const LEVEL_STEP = 0.5;
const NEW_LEVEL = 4;   // niveau donné à l'envoi et au retour d'un effet partagé qu'on ajoute
const RANGE_STEPS: Record<string, number> = { dB: 0.5, "demi-tons": 0.5, "%": 5, ms: 5 };

interface Props {
  server: MixerState;
  strips: Channel[];
  buses: Channel[];
  selection: LinkSelection;
}

// Les effets ajoutés dans ce panneau restent affichés même ramenés à zéro, tant qu'il est
// ouvert : sans cela, un curseur disparaîtrait sous le doigt en arrivant en bas de sa course.
function useOpened() {
  const [opened, setOpened] = useState<string[]>([]);
  return {
    isOpen: (key: string) => opened.includes(key),
    open: (key: string) => setOpened(current => (current.includes(key) ? current : [...current, key])),
    close: (key: string) => setOpened(current => current.filter(known => known !== key)),
  };
}
type Opened = ReturnType<typeof useOpened>;

function Row({ label, note, children }: { label: string; note?: string; children: ReactNode }) {
  return (
    <label className="link-row">
      <span className="link-row-name">{label}{note && <small>{note}</small>}</span>
      {children}
    </label>
  );
}

// ───────────── Effets d'une voie ─────────────

interface ControlRowProps { server: MixerState; bank: Bank; index: number; control: InsertControl; value: number; label?: string }

function ControlRow({ server, bank, index, control, value, label = control.label }: ControlRowProps) {
  const info = server.controls.find(known => known.target === TARGETS[bank] && known.key === control.key);
  if (!info) return null;
  if (control.kind === "choice") {
    return (
      <Row label={label}>
        <select data-control={control.key} value={value} onChange={event => setControl(bank, index, control.key, Number(event.target.value))}>
          {(control.choices ?? []).slice(0, info.max + 1).map((choice, position) => <option key={choice} value={position}>{choice}</option>)}
        </select>
      </Row>
    );
  }
  return (
    <Row label={label}>
      <input
        type="range"
        data-control={control.key}
        min={info.min}
        max={info.max}
        step={control.kind === "level" ? LEVEL_STEP : RANGE_STEPS[control.unit ?? ""] ?? 1}
        value={value}
        onChange={event => setControl(bank, index, control.key, Number(event.target.value))}
      />
      <output>{formatControl(control, value)}</output>
    </Row>
  );
}

interface InsertsProps { server: MixerState; bank: Bank; index: number; channel: Channel; opened: Opened }

function Inserts({ server, bank, index, channel, opened }: InsertsProps) {
  const target = TARGETS[bank];
  const openKey = (insert: Insert) => `${bank}:${insert.key}`;
  const available = insertsOf(target, channel);
  const shown = available.filter(insert => insertActive(insert, channel) || opened.isOpen(openKey(insert)));
  const addable = available.filter(insert => !shown.includes(insert));
  const missing = insertsMissing(target, channel, key => server.controls.some(known => known.target === target && known.key === key));
  const physical = channel.group === "in" || channel.group === "out";
  const side = bank === "strips" ? "entrées" : "sorties";

  const add = (insert: Insert) => {
    opened.open(openKey(insert));
    if (insert.start !== undefined) setControl(bank, index, insert.main, insert.start);
  };
  // Retirer un effet le ramène au repos : son réglage principal, ou toutes ses bandes.
  const remove = (insert: Insert) => {
    opened.close(openKey(insert));
    if (insert.start !== undefined) setControl(bank, index, insert.main, insert.idle);
    else insert.controls.forEach(control => setControl(bank, index, control.key, 0));
  };
  return (
    <>
      {shown.length === 0 && <p className="link-empty">Aucun effet pour l'instant.</p>}
      {shown.map(insert => {
        const removal = <button type="button" className="link-effect-remove" aria-label={`Retirer ${insert.name}`} onClick={() => remove(insert)}>Retirer</button>;
        const rows = insert.controls.map(control => {
          const value = channel.controls?.[control.key];
          // Un effet à un seul curseur tient sur une ligne, qui porte alors son nom.
          const label = insert.controls.length === 1 ? insert.name : control.label;
          return value === undefined ? null : <ControlRow key={control.key} server={server} bank={bank} index={index} control={control} value={value} label={label} />;
        });
        return insert.controls.length === 1 ? (
          <div key={insert.key} className="link-effect" data-insert={insert.key} data-single="true">
            {rows}{removal}
            {insert.note && <p className="link-note">{insert.note}</p>}
          </div>
        ) : (
          <div key={insert.key} className="link-effect" data-insert={insert.key}>
            <div className="link-effect-head"><strong>{insert.name}</strong>{removal}</div>
            {rows}
            {insert.note && <p className="link-note">{insert.note}</p>}
          </div>
        );
      })}
      {addable.length > 0 && (
        <div className="link-add" aria-label={`Ajouter un effet sur ${bank === "strips" ? "l'entrée" : "la sortie"}`}>
          {addable.map(insert => <button key={insert.key} type="button" data-add={insert.key} onClick={() => add(insert)}>+ {insert.name}</button>)}
        </div>
      )}
      {missing.length > 0 && (
        <p className="link-note">
          Réservé aux {side} {physical ? "virtuelles" : "matérielles"} : {missing.map(insert => insert.name).join(", ")}.
        </p>
      )}
    </>
  );
}

// ───────────── Effets partagés ─────────────

interface LevelProps { side: EffectSide; channelIndex: number; channel: Channel; effectIndex: number; label: string; note?: string }

function EffectLevel({ side, channelIndex, channel, effectIndex, label, note }: LevelProps) {
  const level = (side === "send" ? channel.sends : channel.returns)?.[effectIndex] ?? 0;
  return (
    <Row label={label} note={note}>
      <input
        type="range"
        data-side={side}
        min={0}
        max={EFFECT_LEVEL_MAX}
        step={LEVEL_STEP}
        value={level}
        onChange={event => setEffectLevel(side, channelIndex, effectIndex, Number(event.target.value))}
      />
      <output>{formatLevel(level)}</output>
    </Row>
  );
}

function EffectHead({ server, effectIndex }: { server: MixerState; effectIndex: number }) {
  const effect = server.effects[effectIndex];
  return (
    <div className="link-effect-head">
      <strong>{effectName(effect)}</strong>
      {effect.switchable && (
        <button type="button" className="toggle link-effect-switch" aria-pressed={effect.on} onClick={() => toggleEffect(effectIndex)}>
          {effect.on ? "Allumé" : "Arrêté"}
        </button>
      )}
    </div>
  );
}

const names = (channels: Channel[]) => channels.map(displayName).join(", ");

// Les effets partagés qui s'entendent sur un lien, avec leurs deux réglages : l'envoi de
// l'entrée et le retour de la sortie. Chacun sert aussi à d'autres liens, que l'on nomme.
function LinkEffects({ server, strips, buses, strip, bus, opened }: Props & { strip: number; bus: number; opened: Opened }) {
  const [source, target] = [strips[strip], buses[bus]];
  if (server.effects.length === 0) return null;
  if (!source.sends) return <p className="link-note">Pas d'effet partagé ici : dans Voicemeeter, seules les entrées matérielles ont un envoi vers la réverbération, le délai et les FX.</p>;
  const heard = sharedEffects(source, target);
  const shown = server.effects.map((_, position) => position).filter(position => heard.includes(position) || opened.isOpen(`fx:${position}`));
  const addable = server.effects.map((_, position) => position).filter(position => !shown.includes(position));
  const add = (position: number) => {
    opened.open(`fx:${position}`);
    if ((source.sends?.[position] ?? 0) === 0) setEffectLevel("send", strip, position, NEW_LEVEL);
    if ((target.returns?.[position] ?? 0) === 0) setEffectLevel("return", bus, position, NEW_LEVEL);
    switchEffectOn(position);
  };
  return (
    <>
      {shown.map(position => {
        const alsoTo = buses.filter((other, index) => index !== bus && (other.returns?.[position] ?? 0) > 0);
        const alsoFrom = strips.filter((other, index) => index !== strip && (other.sends?.[position] ?? 0) > 0);
        return (
          <div key={position} className="link-effect" data-effect={server.effects[position].key}>
            <EffectHead server={server} effectIndex={position} />
            <EffectLevel side="send" channelIndex={strip} channel={source} effectIndex={position} label="Envoi" note={alsoTo.length ? `sert aussi vers ${names(alsoTo)}` : undefined} />
            <EffectLevel side="return" channelIndex={bus} channel={target} effectIndex={position} label="Retour" note={alsoFrom.length ? `reprend aussi ${names(alsoFrom)}` : undefined} />
          </div>
        );
      })}
      {addable.length > 0 && (
        <div className="link-add" aria-label="Ajouter un effet partagé">
          {addable.map(position => <button key={position} type="button" data-add={server.effects[position].key} onClick={() => add(position)}>+ {effectName(server.effects[position])}</button>)}
        </div>
      )}
    </>
  );
}

// Tous les envois d'une entrée, ou tous les retours d'une sortie.
function ChannelEffects({ server, side, index, channel }: { server: MixerState; side: EffectSide; index: number; channel: Channel }) {
  return (
    <>
      {server.effects.map((effect, position) => (
        <div key={effect.key} className="link-effect" data-effect={effect.key}>
          <EffectHead server={server} effectIndex={position} />
          <EffectLevel side={side} channelIndex={index} channel={channel} effectIndex={position} label={side === "send" ? "Envoi" : "Retour"} />
        </div>
      ))}
    </>
  );
}

// ───────────── Panneau ─────────────

function Column({ scope, tag, title, children }: { scope: string; tag: string; title: string; children: ReactNode }) {
  return (
    <section className="link-column" data-scope={scope}>
      <h3><span className="link-tag">{tag}</span>{title}</h3>
      {children}
    </section>
  );
}

function Panel({ server, strips, buses, selection }: Props) {
  const opened = useOpened();
  const strip = selection.strip === null ? undefined : strips[selection.strip];
  const bus = selection.bus === null ? undefined : buses[selection.bus];
  const isLink = selection.strip !== null && selection.bus !== null;
  const linkedRoutes = strip ? server.routes.filter((_, index) => strip.routes?.[index]) : [];
  const linkedStrips = selection.bus === null ? [] : strips.filter(channel => channel.routes?.[selection.bus ?? -1]);
  const busName = bus && selection.bus !== null ? [server.routes[selection.bus], bus.label].filter(Boolean).join(" ") : "";

  const removeLink = () => {
    if (selection.strip === null || selection.bus === null || !strip) return;
    toggleRoute(selection.strip, selection.bus);
    closeLinkSheet();
    showToast(`${displayName(strip)} → ${server.routes[selection.bus]} : lien retiré`);
  };
  return (
    <>
      <header className="sheet-head link-head">
        <h2 id="link-title">
          {strip && selection.strip !== null && <span className="link-dot" {...colorProps(stripColor(strip.color, selection.strip))} />}
          {strip && displayName(strip)}
          {isLink && <span className="link-arrow" aria-label="vers">→</span>}
          {busName}
        </h2>
        <div className="link-actions">
          {isLink && <button type="button" id="link-remove" className="sheet-action link-remove" onClick={removeLink}>Retirer le lien</button>}
          <button type="button" id="link-close" className="sheet-close" aria-label="Fermer" onClick={closeLinkSheet}>Fermer</button>
        </div>
      </header>
      <div className="link-columns" data-columns={isLink ? 3 : 2}>
        {strip && selection.strip !== null && (
          <Column scope="strip" tag="Entrée" title={displayName(strip)}>
            <p className="link-scope">
              {linkedRoutes.length ? `Ses effets valent pour tous ses liens : ${linkedRoutes.join(", ")}.` : "Ses effets vaudront pour tous ses liens."}
            </p>
            <Inserts server={server} bank="strips" index={selection.strip} channel={strip} opened={opened} />
          </Column>
        )}
        {isLink && strip && bus && selection.strip !== null && selection.bus !== null && (
          <Column scope="link" tag="Ce lien" title={`${displayName(strip)} → ${server.routes[selection.bus]}`}>
            {strip.routeGains ? (
              <>
                <p className="link-scope">Son niveau ne touche rien d'autre.</p>
                <Row label="Niveau">
                  <input
                    type="range"
                    id="link-gain"
                    min={GAIN_MIN}
                    max={GAIN_MAX}
                    step={LEVEL_STEP}
                    value={strip.routeGains[selection.bus] ?? 0}
                    onChange={event => setRouteGain(selection.strip ?? 0, selection.bus ?? 0, Number(event.target.value))}
                  />
                  <output>{formatGain(strip.routeGains[selection.bus] ?? 0)}</output>
                </Row>
              </>
            ) : (
              <p className="link-scope">Ce Voicemeeter n'a pas de niveau par lien : il se règle sur l'entrée ou sur la sortie.</p>
            )}
            {server.effects.length > 0 && <h4><span className="link-tag" data-kind="shared">Partagé</span>Effets qui s'entendent ici</h4>}
            <LinkEffects server={server} strips={strips} buses={buses} selection={selection} strip={selection.strip} bus={selection.bus} opened={opened} />
          </Column>
        )}
        {!isLink && strip && selection.strip !== null && server.effects.length > 0 && (
          <Column scope="shared" tag="Partagé" title="Envois vers les effets">
            {strip.sends
              ? <><p className="link-scope">Un envoi s'entend dans chaque sortie qui reprend l'effet.</p><ChannelEffects server={server} side="send" index={selection.strip} channel={strip} /></>
              : <p className="link-scope">Dans Voicemeeter, seules les entrées matérielles ont un envoi vers les effets partagés.</p>}
          </Column>
        )}
        {bus && selection.bus !== null && (
          <Column scope="bus" tag="Sortie" title={busName}>
            <p className="link-scope">
              {linkedStrips.length ? `Ses effets valent pour tout ce qui y arrive : ${names(linkedStrips)}.` : "Ses effets vaudront pour tout ce qui y arrivera."}
            </p>
            <Inserts server={server} bank="buses" index={selection.bus} channel={bus} opened={opened} />
          </Column>
        )}
        {!isLink && bus && selection.bus !== null && server.effects.length > 0 && (
          <Column scope="shared" tag="Partagé" title="Retours des effets">
            <p className="link-scope">Un retour fait entendre ici chaque entrée qui envoie dans l'effet.</p>
            <ChannelEffects server={server} side="return" index={selection.bus} channel={bus} />
          </Column>
        )}
      </div>
    </>
  );
}

export function LinkSheet() {
  const selection = useStore(state => state.linkSheet);
  const server = useStore(state => state.server);
  const strips = useStore(state => state.view.strips);
  const buses = useStore(state => state.view.buses);

  // Le panneau n'a plus d'objet si sa voie a disparu (Voicemeeter relancé dans une autre
  // édition) ou si son lien a été retiré depuis un autre appareil.
  const strip = selection?.strip == null ? undefined : strips[selection.strip];
  const bus = selection?.bus == null ? undefined : buses[selection.bus];
  const present = selection !== null && (selection.strip === null || strip !== undefined) && (selection.bus === null || bus !== undefined);
  const linked = selection?.strip == null || selection.bus === null || Boolean(strip?.routes?.[selection.bus]);
  const open = Boolean(server) && present && linked;
  useEffect(() => {
    if (selection !== null && !open) closeLinkSheet();
  }, [selection, open]);

  return (
    <Dialog id="link-sheet" className="sheet link-sheet" labelledBy="link-title" open={open} onClose={closeLinkSheet}>
      {open && server && selection && <Panel key={`${selection.strip}:${selection.bus}`} server={server} strips={strips} buses={buses} selection={selection} />}
    </Dialog>
  );
}
