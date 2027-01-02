import { useEffect, useState, type FormEvent, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { post } from "../api";
import { useSecondTap } from "../hooks/useSecondTap";
import { colorProps, stripColor } from "../lib/color";
import { GAIN_MAX, GAIN_MIN, clamp, displayName, formatGain, formatLevel } from "../lib/format";
import { ChannelName } from "./Glyph";
import { formatControl, insertActive, insertsMissing, insertsOf, isPosition, sharedEffects, type Insert, type InsertControl, type InsertPad } from "../lib/inserts";
import { setControl, setEffectLevel, setRouteGain, switchEffectOn, toggleEffect, toggleRoute, type EffectSide } from "../mixer";
import { useStore } from "../store";
import { EFFECT_LEVEL_MAX, TARGETS, effectName, type Bank, type Channel, type LinkSelection, type MixerState, type PresetInfo } from "../types";
import { closeLinkSheet, notify, report, showToast } from "../ui";
import { EqEditor } from "./EqEditor";
import { PRESET_NAME_MAX } from "./LibraryPresets";
import { Surface } from "./Surface";

// Panneau de la vue des liens, ouvert en bas de l'écran pour laisser voir le lien choisi.
// Pour un lien, trois colonnes dans l'ordre du signal : l'entrée, le lien, la sortie. Chacune
// dit ce que ses réglages touchent d'autre, car Voicemeeter n'a pas d'effet propre à un
// lien : seul son niveau lui appartient. Pour une voie seule, ses effets et ses envois
// (entrée) ou ses retours (sortie).

const LEVEL_STEP = 0.5;
const NEW_LEVEL = 4;   // niveau donné à l'envoi et au retour d'un effet partagé qu'on ajoute
const RANGE_STEPS: Record<string, number> = { dB: 0.5, "demi-tons": 0.5, "%": 5, ms: 5 };
const PAD_KEY_STEP = 0.05;   // pas d'une flèche du clavier sur un pavé

interface Props {
  server: MixerState;
  strips: Channel[];
  buses: Channel[];
  selection: LinkSelection;
}

// Les effets ajoutés dans ce panneau restent affichés même ramenés à zéro, tant qu'il est
// ouvert : sans cela, un curseur disparaîtrait sous le doigt en arrivant en bas de sa course.
export function useOpened() {
  const [opened, setOpened] = useState<string[]>([]);
  return {
    isOpen: (key: string) => opened.includes(key),
    open: (key: string) => setOpened(current => (current.includes(key) ? current : [...current, key])),
    close: (key: string) => setOpened(current => current.filter(known => known !== key)),
  };
}
export type Opened = ReturnType<typeof useOpened>;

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

// ───────────── Pavé d'Intellipan ─────────────

interface PadProps { server: MixerState; bank: Bank; index: number; channel: Channel; name: string; pad: InsertPad }

// Un pavé à deux axes : le point suit le doigt, et règle ses deux valeurs d'un coup.
function PadControl({ server, bank, index, channel, name, pad }: PadProps) {
  const info = (key: string) => server.controls.find(known => known.target === TARGETS[bank] && known.key === key);
  const [horizontal, vertical] = [info(pad.x), info(pad.y)];
  const [x, y] = [channel.controls?.[pad.x], channel.controls?.[pad.y]];
  if (!horizontal || !vertical || x === undefined || y === undefined) return null;
  const across = (x - horizontal.min) / (horizontal.max - horizontal.min);
  const up = (y - vertical.min) / (vertical.max - vertical.min);
  const place = (toX: number, toY: number) => {
    setControl(bank, index, pad.x, toX);
    setControl(bank, index, pad.y, toY);
  };
  const follow = (event: PointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    const right = clamp((event.clientX - box.left) / box.width, 0, 1);
    const above = clamp(1 - (event.clientY - box.top) / box.height, 0, 1);
    place(horizontal.min + right * (horizontal.max - horizontal.min), vertical.min + above * (vertical.max - vertical.min));
  };
  const nudge = (event: KeyboardEvent<HTMLDivElement>) => {
    const moves: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] };
    const move = moves[event.key];
    if (!move) return;
    event.preventDefault();
    place(x + move[0] * PAD_KEY_STEP, y + move[1] * PAD_KEY_STEP);
  };
  const shown = (share: number) => `${Math.round(share * 100)} %`.replace("-", "−");
  return (
    <div
      className="pad"
      data-pad={pad.x}
      role="group"
      tabIndex={0}
      aria-label={`${name} : ${pad.left} à ${pad.right}, ${pad.top} vers le haut. Flèches pour déplacer le point.`}
      onPointerDown={event => {
        if (event.button !== 0) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        follow(event);
      }}
      onPointerMove={event => {
        if (event.currentTarget.hasPointerCapture(event.pointerId)) follow(event);
      }}
      onKeyDown={nudge}
    >
      <span className="pad-label" data-edge="left">{pad.left}</span>
      <span className="pad-label" data-edge="right">{pad.right}</span>
      <span className="pad-label" data-edge="top">{pad.top}</span>
      <span className="pad-dot" style={{ left: `${across * 100}%`, top: `${(1 - up) * 100}%` }} />
      <output className="pad-value">{shown(across - 0.5)} · {shown(up)}</output>
    </div>
  );
}

// ───────────── Effets préfaits ─────────────

function PresetChip({ preset, onApply, onRemove }: { preset: PresetInfo; onApply: () => void; onRemove: () => void }) {
  const [armed, confirm] = useSecondTap();
  return (
    <span className="link-preset" data-builtin={preset.builtIn}>
      <button type="button" data-preset={preset.name} onClick={onApply}>{preset.name}</button>
      {!preset.builtIn && (
        // Un effet enregistré se supprime en deux appuis : le premier pose la question.
        <button type="button" className="link-preset-remove" data-armed={armed} aria-label={`Supprimer l'effet ${preset.name}`} onClick={() => confirm() && onRemove()}>
          {armed ? "Supprimer ?" : "×"}
        </button>
      )}
    </span>
  );
}

interface PresetsProps { server: MixerState; bank: Bank; index: number; channel: Channel }

// Effets préfaits d'une voie : ceux fournis, et ses propres réglages enregistrés sous un
// nom. Seuls ceux qui règlent au moins un traitement de cette voie sont proposés.
export function Presets({ server, bank, index, channel }: PresetsProps) {
  const target = TARGETS[bank];
  const [naming, setNaming] = useState<string | null>(null);   // null : pas de nom en cours de saisie
  if (!channel.controls) return null;
  const offered = server.presets.filter(preset => preset.target === target && preset.keys.some(key => channel.controls?.[key] !== undefined));
  const apply = (name: string) => {
    post("/api/presets/apply", { target, index, name }).then(notify(`« ${name} » appliqué à ${displayName(channel)}`)).catch(report);
  };
  const remove = (name: string) => {
    post("/api/presets/delete", { target, name }).then(notify(`Effet « ${name} » supprimé`)).catch(report);
  };
  const save = (event: FormEvent) => {
    event.preventDefault();
    const name = (naming ?? "").trim();
    if (!name) return;
    post("/api/presets/save", { target, index, name }).then(() => {
      setNaming(null);
      showToast(`Réglages de ${displayName(channel)} enregistrés sous « ${name} »`);
    }).catch(report);
  };
  return (
    <div className="link-presets" data-presets={bank}>
      <h4>Effets préfaits</h4>
      <div className="link-add" aria-label="Effets préfaits">
        {offered.map(preset => <PresetChip key={preset.name} preset={preset} onApply={() => apply(preset.name)} onRemove={() => remove(preset.name)} />)}
        {naming === null && <button type="button" data-preset-save="true" onClick={() => setNaming("")}>+ Enregistrer ces réglages</button>}
      </div>
      {naming !== null && (
        <form className="link-preset-form" onSubmit={save}>
          <input
            type="text"
            data-preset-name="true"
            maxLength={PRESET_NAME_MAX}
            autoComplete="off"
            enterKeyHint="done"
            placeholder="Nom de l'effet"
            aria-label="Nom de l'effet à enregistrer"
            required
            autoFocus
            value={naming}
            onChange={event => setNaming(event.target.value)}
          />
          <button type="submit">Enregistrer</button>
          <button type="button" onClick={() => setNaming(null)}>Annuler</button>
        </form>
      )}
    </div>
  );
}

interface InsertsProps {
  server: MixerState;
  bank: Bank;
  index: number;
  channel: Channel;
  opened: Opened;
  onEditEq: () => void;
  only?: "sound" | "position";   // le détail d'une voie range à part la position dans l'espace
}

export function Inserts({ server, bank, index, channel, opened, onEditEq, only }: InsertsProps) {
  const target = TARGETS[bank];
  const openKey = (insert: Insert) => `${bank}:${insert.key}`;
  const wanted = (insert: Insert) => only === undefined || (only === "position") === isPosition(insert);
  const available = insertsOf(target, channel).filter(wanted);
  const shown = available.filter(insert => insertActive(insert, channel) || opened.isOpen(openKey(insert)));
  const addable = available.filter(insert => !shown.includes(insert));
  const missing = insertsMissing(target, channel, key => server.controls.some(known => known.target === target && known.key === key)).filter(wanted);
  const physical = channel.group === "in" || channel.group === "out";
  const side = bank === "strips" ? "entrées" : "sorties";

  const add = (insert: Insert) => {
    opened.open(openKey(insert));
    if (insert.start !== undefined) setControl(bank, index, insert.main, insert.start);
  };
  // Retirer un effet le ramène au repos : son réglage principal, ou toutes ses bandes.
  const remove = (insert: Insert) => {
    opened.close(openKey(insert));
    if (insert.pad) [insert.pad.x, insert.pad.y].forEach(key => setControl(bank, index, key, 0));
    else if (insert.start !== undefined) setControl(bank, index, insert.main, insert.idle);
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
        if (insert.pad) {
          return (
            <div key={insert.key} className="link-effect" data-insert={insert.key}>
              <div className="link-effect-head"><strong>{insert.name}</strong>{removal}</div>
              <PadControl server={server} bank={bank} index={index} channel={channel} name={insert.name} pad={insert.pad} />
              {insert.note && <p className="link-note">{insert.note}</p>}
            </div>
          );
        }
        return insert.controls.length === 1 ? (
          <div key={insert.key} className="link-effect" data-insert={insert.key} data-single="true">
            {rows}{removal}
            {insert.key === "eq" && <button type="button" className="link-eq-open" data-eq-open={bank} onClick={onEditEq}>Régler les six bandes</button>}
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
export function ChannelEffects({ server, side, index, channel }: { server: MixerState; side: EffectSide; index: number; channel: Channel }) {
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
  const [eqBank, setEqBank] = useState<Bank | null>(null);   // voie dont on règle l'égaliseur, à la place des colonnes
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
  const eqIndex = eqBank === "strips" ? selection.strip : eqBank === "buses" ? selection.bus : null;
  if (eqBank && eqIndex !== null) {
    const edited = eqBank === "strips" ? strip : bus;
    return (
      <>
        <header className="sheet-head link-head">
          <h2 id="link-title">Égaliseur · {eqBank === "strips" ? edited && displayName(edited) : busName}</h2>
          <div className="link-actions">
            <button type="button" id="eq-back" className="sheet-action" onClick={() => setEqBank(null)}>Retour</button>
            <button type="button" id="link-close" className="sheet-close" aria-label="Fermer" onClick={closeLinkSheet}>Fermer</button>
          </div>
        </header>
        <div className="link-columns" data-columns={1}>
          <EqEditor bank={eqBank} index={eqIndex} onUnavailable={() => setEqBank(null)} />
        </div>
      </>
    );
  }
  return (
    <>
      <header className="sheet-head link-head">
        <h2 id="link-title">
          {strip && selection.strip !== null && <span className="link-dot" {...colorProps(stripColor(strip.color, selection.strip))} />}
          {strip && <ChannelName channel={strip} />}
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
            <Presets server={server} bank="strips" index={selection.strip} channel={strip} />
            <Inserts server={server} bank="strips" index={selection.strip} channel={strip} opened={opened} onEditEq={() => setEqBank("strips")} />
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
            <Presets server={server} bank="buses" index={selection.bus} channel={bus} />
            <Inserts server={server} bank="buses" index={selection.bus} channel={bus} opened={opened} onEditEq={() => setEqBank("buses")} />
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
  const blocked = useStore(state => state.stale || state.locked);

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
    <Surface id="link-sheet" className="sheet link-sheet" labelledBy="link-title" open={open} onClose={closeLinkSheet} wide="dock" inert={blocked}>
      {open && server && selection && <Panel key={`${selection.strip}:${selection.bus}`} server={server} strips={strips} buses={buses} selection={selection} />}
    </Surface>
  );
}
