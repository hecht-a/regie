import { useCallback, useEffect, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { errorMessage, getJSON, post, postForJSON } from "../../api";
import { displayName, searchKey } from "../../lib/format";
import { iconCaption } from "../../lib/icons";
import { macroImageUrl, uploadMacroImage } from "../../lib/image";
import { pageOf } from "../../lib/macroGrid";
import { appName, MEDIA_KEYS } from "../../macros";
import { getState } from "../../store";
import {
  BANK_CAPTIONS, TARGETS,
  type AppSound, type Bank, type Channel, type ChannelRef, type LiveValue, type Macro, type MacroDisplay, type MacroKind, type MacroMode,
  type MacroShape, type MacroSize, type MediaKey, type PcApp,
} from "../../types";
import { useSecondTap } from "../../hooks/useSecondTap";
import { notify, report, showToast } from "../../ui";
import { ChannelName } from "../Glyph";
import { IconPicker } from "../IconPicker";
import { AppIcon, MacroFace, MacroIcon } from "../MacroButton";
import { Swatches } from "../Swatches";

// Éditeur de bouton macro. Le même formulaire sert à créer un bouton et à en modifier
// un ; un aperçu montre le bouton tel qu'il sera, couleur et contraste compris.

const DISPLAYS: Options<MacroDisplay> = [
  ["", "Icône et libellé"],
  ["icon", "Icône seule"],
  ["label", "Libellé seul"],
];
const SIZES: Options<MacroSize> = [
  ["", "Normale"],
  ["small", "Petite"],
  ["large", "Grande"],
  ["fit", "Ajustée à la case"],
];
const APP_CHOICES_SHOWN = 60;   // au-delà, la recherche affine la liste des applications
const LABEL_MAX = 24;
const GROUP_MAX = 24;
const MACRO_INDEX_MAX = 79;     // MacroButtons compte 80 boutons, numérotés à partir de 0
const BANKS: Bank[] = ["strips", "buses"];

type Options<T extends string> = readonly (readonly [value: T, caption: string])[];


const ACTIONS: Options<MacroKind> = [
  ["", "Actionner un bouton de MacroButtons"],
  ["scene", "Rappeler une scène"],
  ["mute", "Couper ou rétablir des voies"],
  ["gain", "Mettre des voies à un niveau"],
  ["route", "Ouvrir ou fermer un lien"],
  ["media", "Presser une touche multimédia du PC"],
  ["app", "Ouvrir une application du PC"],
  ["label", "Titre de zone (n'agit pas)"],
  ["value", "Case en direct : afficher une valeur"],
  ["fader", "Curseur de volume"],
];
const LIVE_VALUES: Options<LiveValue> = [
  ["playing", "Le morceau en cours, avec ses commandes"],
  ["level", "Le niveau d'une voie"],
  ["system", "La charge du PC (processeur et mémoire)"],
];
// Façons de couper des voies : d'un appui sur deux, ou le temps de l'appui.
type MuteStyle = "toggle" | "cough" | "talk";
const MUTE_STYLES: Options<MuteStyle> = [
  ["toggle", "Deux positions : un appui coupe, le suivant rétablit"],
  ["cough", "Tousser : coupé tant que le doigt reste posé"],
  ["talk", "Parler : rétabli tant que le doigt reste posé"],
];
const MUTE_HINTS: Record<MuteStyle, string> = {
  toggle: "Un appui coupe toutes ces voies, le suivant les rétablit. Le bouton s'allume quand elles sont toutes coupées.",
  cough: "Les voies sont coupées tant que le doigt reste posé, puis reviennent comme elles étaient : une voie déjà coupée le reste.",
  talk: "Les voies sont rétablies tant que le doigt reste posé, puis coupées de nouveau : de quoi ne parler qu'en appuyant.",
};
const MEDIA_OPTIONS: Options<MediaKey> = [
  ["playPause", MEDIA_KEYS.playPause.caption],
  ["next", MEDIA_KEYS.next.caption],
  ["previous", MEDIA_KEYS.previous.caption],
  ["stop", MEDIA_KEYS.stop.caption],
];
const MODES: Options<MacroMode> = [
  ["pulse", "Impulsion : un appui bref"],
  ["toggle", "Deux positions : allumé ou éteint"],
  ["hold", "Maintenu : actif tant que le doigt reste posé"],
];

// ───────────── Saisie en cours ─────────────

// Les champs du formulaire, tels que saisis : les nombres y restent du texte.
interface Fields {
  action: MacroKind;
  index: string;
  label: string;
  mode: MacroMode;
  scene: string;
  channels: ChannelRef[];   // voies visées par une action sur les voies
  muteStyle: MuteStyle;
  linkStrip: string;        // entrée d'où part le lien, par son numéro
  linkRoute: string;        // sortie où il arrive (A1, B2…)
  media: MediaKey;
  gain: string;
  app: string;              // identifiant de l'application à ouvrir
  icon: string;
  iconOn: string;           // icône du bouton allumé ; vide : la même, pleine
  color: string;
  colorOn: string;
  display: MacroDisplay;
  size: MacroSize;
  group: string;
  wide: boolean;
  confirm: boolean;
  page: string;
  longPress: string;        // identifiant du bouton déclenché par un appui long ; vide : aucun
  hidden: boolean;
  value: LiveValue;
  cellChannel: string;      // voie d'une case de niveau ou d'un curseur, écrite « strip:0 »
  sound: string;            // application d'un curseur ; vide : le curseur règle la voie
  image: string;            // empreinte de l'image envoyée ; vide : pas d'image
}

type SetField = <K extends keyof Fields>(name: K, value: Fields[K]) => void;

interface FieldsProps {
  fields: Fields;
  set: SetField;
}

// Ce qui entoure le bouton à l'ouverture de l'éditeur : de quoi remplir ses listes.
interface Surroundings {
  scenes: string[];
  groups: string[];
  view: Record<Bank, Channel[]>;
  routes: string[];   // sorties de ce Voicemeeter, dans l'ordre des voies de sortie
  pages: string[];    // pages du pavé
  padPage: string;    // celle qui est ouverte : un nouveau bouton y va
  others: Macro[];    // les autres boutons qu'un appui long peut déclencher
}

interface MacroDraft extends MacroShape {
  id: number;   // 0 : création ; sinon l'identifiant du bouton modifié
}

function readSurroundings(macro: Macro | null): Surroundings {
  const { server, view, padPage } = getState();
  return {
    pages: server?.macroPages ?? [],
    padPage,
    // Ni lui-même, ni un bouton maintenu, ni un titre : un appui long déclenche d'un coup.
    others: (server?.macros ?? []).filter(other => other.id !== macro?.id && other.mode !== "hold" && other.kind !== "label"),
    // La scène d'un bouton reste proposée même si elle a été supprimée depuis.
    scenes: [...new Set([...(server?.scenes ?? []), ...(macro?.scene ? [macro.scene] : [])])],
    groups: [...new Set((server?.macros ?? []).flatMap(other => (other.group ? [other.group] : [])))],
    view,
    routes: server?.routes ?? [],
  };
}

function muteStyleOf(macro: Macro | null): MuteStyle {
  if (macro?.kind !== "mute" || macro.mode !== "hold") return "toggle";
  return macro.invert ? "talk" : "cough";
}

function initialFields(macro: Macro | null, { scenes, routes, pages, padPage }: Surroundings): Fields {
  const action = macro?.kind ?? "";
  const linked = action === "route";
  const ownsButton = action === "";   // seul un bouton de MacroButtons a un numéro et un type
  return {
    action,
    index: ownsButton && macro?.index !== undefined ? String(macro.index) : "",
    label: macro?.label ?? "",
    mode: ownsButton ? macro?.mode ?? "pulse" : "pulse",
    scene: macro?.scene || scenes[0] || "",
    // Les voies d'un bouton de lien sont son entrée : elles ne se cochent pas.
    channels: linked ? [] : (macro?.channels ?? []).map(({ target, index }) => ({ target, index })),
    muteStyle: muteStyleOf(macro),
    linkStrip: String((linked && macro?.channels?.[0]?.index) || 0),
    linkRoute: (linked && macro?.route) || routes[0] || "",
    media: macro?.media ?? "playPause",
    gain: String(macro?.gain ?? 0),
    app: macro?.app ?? "",
    icon: macro?.icon ?? "",
    iconOn: macro?.iconOn ?? "",
    color: macro?.color ?? "",
    colorOn: macro?.colorOn ?? "",
    display: macro?.display ?? "",
    size: macro?.size ?? "",
    group: macro?.group ?? "",
    wide: Boolean(macro?.wide),
    confirm: Boolean(macro?.confirm),
    // Un nouveau bouton va sur la page ouverte du pavé.
    page: macro ? pageOf(macro, pages) : pages.includes(padPage) ? padPage : pages[0] ?? "",
    longPress: macro?.longPress ? String(macro.longPress) : "",
    hidden: Boolean(macro?.hidden),
    value: macro?.value ?? "playing",
    cellChannel: action === "value" || action === "fader" ? channelKey(macro?.channels?.[0]) : "strip:0",
    sound: macro?.sound ?? "",
    image: macro?.image ?? "",
  };
}

// Le bouton tel qu'il sera enregistré : seuls les réglages de l'action choisie en font partie.
function toDraft(id: number, fields: Fields): MacroDraft {
  const kind = fields.action;
  // Une action de Régie impose son mode ; le serveur fait de même de son côté.
  const held = kind === "mute" && fields.muteStyle !== "toggle";
  // Un titre, une case en direct ou un curseur ne se pressent pas comme un bouton.
  const passive = kind === "label" || kind === "value" || kind === "fader";
  const mode: MacroMode = kind === "" ? fields.mode : held ? "hold" : kind === "mute" || kind === "route" ? "toggle" : "pulse";
  return {
    id,
    kind,
    ...(kind === "" && { index: Number(fields.index) }),
    ...(kind === "scene" && { scene: fields.scene }),
    ...((kind === "mute" || kind === "gain") && { channels: fields.channels }),
    ...(kind === "gain" && { gain: Number(fields.gain) }),
    ...(kind === "app" && { app: fields.app }),
    ...(held && { invert: fields.muteStyle === "talk" }),
    ...(kind === "route" && { channels: [{ target: "strip" as const, index: Number(fields.linkStrip) }], route: fields.linkRoute }),
    ...(kind === "media" && { media: fields.media }),
    label: fields.label.trim(),
    mode,
    color: fields.color,
    colorOn: fields.colorOn,
    display: fields.display,
    size: fields.size,
    icon: fields.icon.trim(),
    // Seul un bouton à deux positions ou maintenu s'allume.
    iconOn: mode === "pulse" ? "" : fields.iconOn.trim(),
    wide: fields.wide,
    group: fields.group.trim(),
    // Un bouton maintenu agit dès que le doigt se pose : il n'y a rien à confirmer.
    confirm: fields.confirm && mode !== "hold",
    page: fields.page,
    ...(fields.longPress && mode !== "hold" && !passive && { longPress: Number(fields.longPress) }),
    hidden: fields.hidden && !passive,
    ...(kind === "value" && { value: fields.value }),
    ...(kind === "value" && fields.value === "level" && { channels: [channelOf(fields.cellChannel)] }),
    ...(kind === "fader" && (fields.sound ? { sound: fields.sound } : { channels: [channelOf(fields.cellChannel)] })),
    ...(fields.image && { image: fields.image }),
  };
}

// Une voie dans une liste déroulante : « strip:0 ».
const channelKey = (channel: ChannelRef | undefined) => (channel ? `${channel.target}:${channel.index}` : "strip:0");
function channelOf(key: string): ChannelRef {
  const [target, index] = key.split(":");
  return { target: target === "bus" ? "bus" : "strip", index: Number(index) };
}

const sameChannel = (one: ChannelRef, other: ChannelRef) => one.target === other.target && one.index === other.index;

function toggleChannel(chosen: ChannelRef[], channel: ChannelRef): ChannelRef[] {
  const others = chosen.filter(other => !sameChannel(other, channel));
  return others.length < chosen.length ? others : [...chosen, channel];
}

// ───────────── Briques du formulaire ─────────────

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="field">
      <span>{label}</span>
      {children}
    </label>
  );
}

interface SelectProps<T extends string> {
  id: string;
  value: T;
  options: Options<T>;
  onChange: (value: T) => void;
}

function Select<T extends string>({ id, value, options, onChange }: SelectProps<T>) {
  return (
    <select
      id={id}
      value={value}
      onChange={event => {
        const picked = options.find(([key]) => key === event.target.value);
        if (picked) onChange(picked[0]);
      }}
    >
      {options.map(([key, caption]) => <option key={key} value={key}>{caption}</option>)}
    </select>
  );
}

interface CheckProps {
  id: string;
  label: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
}

function Check({ id, label, checked, disabled, onChange }: CheckProps) {
  return (
    <label className="check">
      <input id={id} type="checkbox" checked={checked} disabled={disabled} onChange={event => onChange(event.target.checked)} /> {label}
    </label>
  );
}

// Champs propres à une ou plusieurs actions : ils ne s'affichent que pour elles. Un groupe
// masqué est aussi désactivé, pour que ses champs obligatoires ne bloquent pas
// l'enregistrement.
function ActionFields({ kinds, action, children }: { kinds: string; action: MacroKind; children: ReactNode }) {
  const shown = kinds.split(" ").includes(action);
  return <fieldset data-action-fields={kinds} hidden={!shown} disabled={!shown}>{children}</fieldset>;
}

// ───────────── Ouvrir une application du PC ─────────────

interface AppList {
  apps: PcApp[] | null;   // null tant que le PC n'a pas répondu
  notice: string;         // où en est la lecture, quand il n'y a pas de liste à montrer
}

// Applications du menu Démarrer du PC, demandées quand l'action les réclame. L'éditeur
// repart de zéro à chaque ouverture, la liste aussi : le menu Démarrer a pu changer.
function useApps(wanted: boolean): AppList {
  const [list, setList] = useState<AppList>({ apps: null, notice: "" });
  const requested = useRef(false);
  useEffect(() => {
    if (!wanted || requested.current) return;
    requested.current = true;
    setList({ apps: null, notice: "Lecture du menu Démarrer du PC…" });
    getJSON<{ apps: PcApp[] | null }>("/api/apps")
      .then(({ apps }) => setList({ apps: apps ?? [], notice: "" }))
      .catch((error: unknown) => {
        requested.current = false;   // nouvel essai quand l'action sera choisie de nouveau
        setList({ apps: null, notice: `Liste des applications indisponible : ${errorMessage(error)}` });
      });
  }, [wanted]);
  return list;
}

// Les applications à proposer pour une recherche, et ce qu'il faut en dire.
function listApps(apps: PcApp[], search: string, chosenId: string): { shown: PcApp[]; status: string } {
  const wanted = searchKey(search.trim());
  const matches = apps.filter(app => searchKey(app.name).includes(wanted));
  // L'application choisie reste en tête, même quand la recherche ne la retient pas.
  const chosen = apps.find(app => app.id === chosenId);
  const shown = [...(chosen ? [chosen] : []), ...matches.filter(app => app !== chosen)].slice(0, APP_CHOICES_SHOWN);
  const left = matches.length - shown.length;
  if (chosenId && !chosen) return { shown, status: `« ${appName(chosenId)} » n'est plus dans le menu Démarrer du PC.` };
  if (apps.length === 0) return { shown, status: "Aucune application trouvée dans le menu Démarrer du PC." };
  if (matches.length === 0) return { shown, status: "Aucune application ne correspond." };
  return { shown, status: left > 0 ? `${left} autres applications : précise la recherche.` : "" };
}

interface AppFieldsProps {
  action: MacroKind;
  chosen: string;
  onChoose: (app: PcApp) => void;
}

function AppFields({ action, chosen, onChoose }: AppFieldsProps) {
  // La recherche ne change pas le bouton : elle reste ici, et l'aperçu tel quel.
  const [search, setSearch] = useState("");
  const { apps, notice } = useApps(action === "app");
  const { shown, status } = apps ? listApps(apps, search, chosen) : { shown: [], status: notice };
  return (
    <ActionFields kinds="app" action={action}>
      <Field label="Application à ouvrir">
        <input
          id="macro-app-search"
          type="search"
          placeholder="Chercher dans le menu Démarrer"
          autoComplete="off"
          enterKeyHint="search"
          value={search}
          onChange={event => setSearch(event.target.value)}
          // La touche « Rechercher » du clavier referme le clavier : elle ne doit pas
          // enregistrer le bouton, qui n'a pas encore d'application.
          onKeyDown={event => {
            if (event.key !== "Enter") return;
            event.preventDefault();
            event.currentTarget.blur();
          }}
        />
      </Field>
      <div id="macro-apps" className="app-choices" role="listbox" aria-label="Applications du menu Démarrer">
        {shown.map(app => (
          <button key={app.id} type="button" className="app-choice" role="option" aria-selected={app.id === chosen} onClick={() => onChoose(app)}>
            <AppIcon id={app.id} />
            <span>{app.name}</span>
          </button>
        ))}
      </div>
      <p id="macro-apps-status" className="settings-hint" role="status">{status}</p>
      <p className="settings-hint">La liste est celle du menu Démarrer du PC, applications du Microsoft Store comprises. Pour une application absente, crée-lui un raccourci dans le menu Démarrer. Son icône s'affiche sur le bouton, sauf si tu lui en choisis une autre plus bas.</p>
    </ActionFields>
  );
}

// ───────────── Actionner un bouton de MacroButtons ─────────────

function LearnButton({ onDetect }: { onDetect: (index: number) => void }) {
  const [listening, setListening] = useState(false);
  const learn = async () => {
    // Le PC répond dès qu'un bouton bouge dans MacroButtons, ou au bout de dix secondes.
    setListening(true);
    try {
      const { index } = await postForJSON<{ index: number }>("/api/macros/learn");
      if (index < 0) {
        showToast("Aucun appui détecté. MacroButtons est-il lancé ?", "error");
      } else {
        onDetect(index);
        showToast(`Bouton n° ${index} détecté`);
      }
    } catch (error) {
      report(error);
    } finally {
      setListening(false);
    }
  };
  return (
    <button type="button" id="macro-learn" disabled={listening} onClick={learn}>
      {listening ? "Appuie dans MacroButtons…" : "Détecter"}
    </button>
  );
}

function ButtonFields({ fields, set }: FieldsProps) {
  const indexInput = useRef<HTMLInputElement>(null);
  const test = () => {
    const input = indexInput.current;
    if (!input || input.value === "" || !input.checkValidity()) {
      showToast(`Indique d'abord un numéro de 0 à ${MACRO_INDEX_MAX}`, "error");
      return;
    }
    const index = Number(input.value);
    post("/api/macros/test", { index }).then(notify(`Appui envoyé au bouton n° ${index}`)).catch(report);
  };
  return (
    <ActionFields kinds="" action={fields.action}>
      <div className="field-row">
        <Field label="N° dans MacroButtons">
          <input
            ref={indexInput}
            id="macro-index"
            type="number"
            min={0}
            max={MACRO_INDEX_MAX}
            step={1}
            inputMode="numeric"
            required
            value={fields.index}
            onChange={event => set("index", event.target.value)}
          />
        </Field>
        <LearnButton onDetect={index => set("index", String(index))} />
        <button type="button" id="macro-test" onClick={test}>Tester</button>
      </div>
      <p className="settings-hint">Le numéro part de 0 : le premier bouton en haut à gauche, puis ligne par ligne. « Détecter » le trouve pour toi : appuie ensuite sur le bouton dans MacroButtons, en le tenant un instant. « Tester » envoie un appui bref à ce numéro.</p>
      <Field label="Type">
        <Select id="macro-kind" value={fields.mode} options={MODES} onChange={mode => set("mode", mode)} />
      </Field>
    </ActionFields>
  );
}

// ───────────── Agir sur le mixeur ─────────────

function SceneFields({ fields, set, scenes }: FieldsProps & { scenes: string[] }) {
  return (
    <ActionFields kinds="scene" action={fields.action}>
      <Field label="Scène à rappeler">
        <select id="macro-scene" required value={fields.scene} onChange={event => set("scene", event.target.value)}>
          {scenes.map(scene => <option key={scene}>{scene}</option>)}
        </select>
      </Field>
      <p id="macro-scene-empty" className="settings-hint" hidden={scenes.length > 0}>Aucune scène n'est enregistrée : crées-en une dans la rubrique Scènes.</p>
    </ActionFields>
  );
}

function ChannelFields({ fields, set, view }: FieldsProps & { view: Record<Bank, Channel[]> }) {
  const chip = (bank: Bank, channel: Channel, index: number) => {
    const wanted: ChannelRef = { target: TARGETS[bank], index };
    return (
      <button
        key={index}
        type="button"
        className="toggle visibility"
        aria-pressed={fields.channels.some(other => sameChannel(other, wanted))}
        onClick={() => set("channels", toggleChannel(fields.channels, wanted))}
      >
        <ChannelName channel={channel} />
      </button>
    );
  };
  return (
    <ActionFields kinds="mute gain" action={fields.action}>
      <div className="field">
        <span>Voies concernées</span>
        <div id="macro-channels" className="settings-channels">
          {BANKS.map(bank => (
            <div key={bank} className="settings-group">
              <span className="settings-group-caption">{BANK_CAPTIONS[bank]}</span>
              {view[bank].map((channel, index) => chip(bank, channel, index))}
            </div>
          ))}
        </div>
      </div>
    </ActionFields>
  );
}

function MuteFields({ fields, set }: FieldsProps) {
  return (
    <ActionFields kinds="mute" action={fields.action}>
      <Field label="Façon de couper">
        <Select id="macro-mute-style" value={fields.muteStyle} options={MUTE_STYLES} onChange={style => set("muteStyle", style)} />
      </Field>
      <p className="settings-hint" data-action-hint="mute">{MUTE_HINTS[fields.muteStyle]}</p>
    </ActionFields>
  );
}

function LinkFields({ fields, set, view, routes }: FieldsProps & { view: Record<Bank, Channel[]>; routes: string[] }) {
  return (
    <ActionFields kinds="route" action={fields.action}>
      <div className="field-pair">
        <Field label="Entrée">
          <select id="macro-link-strip" value={fields.linkStrip} onChange={event => set("linkStrip", event.target.value)}>
            {view.strips.map((channel, index) => <option key={index} value={index}>{displayName(channel)}</option>)}
          </select>
        </Field>
        <Field label="Sortie">
          <select id="macro-link-route" required value={fields.linkRoute} onChange={event => set("linkRoute", event.target.value)}>
            {routes.map((route, index) => {
              const bus = view.buses[index];
              return <option key={route} value={route}>{bus?.label ? `${route} · ${displayName(bus)}` : route}</option>;
            })}
          </select>
        </Field>
      </div>
      <p className="settings-hint">Un appui ouvre le lien, le suivant le ferme ; le bouton s'allume quand le lien est ouvert. Pour t'entendre dans le casque d'un appui : ton micro vers la sortie du casque.</p>
    </ActionFields>
  );
}

function MediaFields({ fields, set }: FieldsProps) {
  return (
    <ActionFields kinds="media" action={fields.action}>
      <Field label="Touche">
        <Select id="macro-media" value={fields.media} options={MEDIA_OPTIONS} onChange={media => set("media", media)} />
      </Field>
      <p className="settings-hint">Comme la touche du clavier du PC : c'est le lecteur en cours (Spotify, Apple Music, une vidéo dans le navigateur) qui y répond.</p>
    </ActionFields>
  );
}

function GainFields({ fields, set }: FieldsProps) {
  return (
    <ActionFields kinds="gain" action={fields.action}>
      <Field label="Niveau, en dB (de −60 à +12)">
        <input
          id="macro-gain"
          type="number"
          min={-60}
          max={12}
          step={0.5}
          inputMode="decimal"
          required
          value={fields.gain}
          onChange={event => set("gain", event.target.value)}
        />
      </Field>
    </ActionFields>
  );
}

// ───────────── Apparence du bouton ─────────────

// Liste déroulante d'une voie, entrées puis sorties.
function ChannelSelect({ id, value, view, onChange }: { id: string; value: string; view: Record<Bank, Channel[]>; onChange: (value: string) => void }) {
  return (
    <select id={id} value={value} onChange={event => onChange(event.target.value)}>
      {BANKS.map(bank => (
        <optgroup key={bank} label={BANK_CAPTIONS[bank]}>
          {view[bank].map((channel, index) => <option key={index} value={`${TARGETS[bank]}:${index}`}>{displayName(channel)}</option>)}
        </optgroup>
      ))}
    </select>
  );
}

// Case en direct : ce qu'elle montre.
function ValueFields({ fields, set, view }: FieldsProps & { view: Record<Bank, Channel[]> }) {
  return (
    <ActionFields kinds="value" action={fields.action}>
      <Field label="Valeur affichée">
        <Select id="macro-value" value={fields.value} options={LIVE_VALUES} onChange={value => set("value", value)} />
      </Field>
      {fields.value === "level" && (
        <Field label="Voie">
          <ChannelSelect id="macro-value-channel" value={fields.cellChannel} view={view} onChange={value => set("cellChannel", value)} />
        </Field>
      )}
      <p className="settings-hint">
        {fields.value === "playing" && "Le titre, l'artiste et la pochette de ce qui joue sur le PC, avec précédent, lecture ou pause, et suivant. Il faut un lecteur qui s'annonce à Windows : Spotify, Apple Music, un navigateur."}
        {fields.value === "level" && "Le vumètre de la voie et son niveau ; toucher la case ouvre son panneau."}
        {fields.value === "system" && "La charge du processeur et la mémoire occupée du PC."}
      </p>
    </ActionFields>
  );
}

// Curseur : le niveau d'une voie, ou le volume d'une application du PC.
function FaderFields({ fields, set, view }: FieldsProps & { view: Record<Bank, Channel[]> }) {
  const [apps, setApps] = useState<AppSound[]>([]);
  const wanted = fields.action === "fader";
  useEffect(() => {
    if (!wanted) return;
    getJSON<{ apps: AppSound[] }>("/api/appvolumes").then(({ apps: found }) => setApps(found)).catch(() => setApps([]));
  }, [wanted]);
  // L'application déjà choisie reste proposée même si elle ne joue pas en ce moment.
  const listed = apps.some(app => app.id === fields.sound) || !fields.sound ? apps : [...apps, { id: fields.sound, name: appName(fields.sound), volume: 1, mute: false, active: false, peak: 0 }];
  return (
    <ActionFields kinds="fader" action={fields.action}>
      <Field label="Ce que règle le curseur">
        <select id="macro-fader-target" value={fields.sound ? `app:${fields.sound}` : "channel"} onChange={event => set("sound", event.target.value.startsWith("app:") ? event.target.value.slice(4) : "")}>
          <option value="channel">Le niveau d'une voie</option>
          {listed.map(app => <option key={app.id} value={`app:${app.id}`}>Le volume de {app.name}</option>)}
        </select>
      </Field>
      {!fields.sound && (
        <Field label="Voie">
          <ChannelSelect id="macro-fader-channel" value={fields.cellChannel} view={view} onChange={value => set("cellChannel", value)} />
        </Field>
      )}
      <p className="settings-hint">Les applications proposées sont celles qui jouent du son sur le PC en ce moment. Agrandis la case sur le pavé pour un curseur plus long.</p>
    </ActionFields>
  );
}

// Image du bouton, envoyée depuis l'appareil : elle remplace l'icône, allumé comme éteint.
function ImageField({ fields, set }: FieldsProps) {
  const [sending, setSending] = useState(false);
  const pick = (file: File | undefined) => {
    if (!file) return;
    setSending(true);
    uploadMacroImage(file).then(id => set("image", id)).catch(report).finally(() => setSending(false));
  };
  return (
    <div className="field">
      <span>Image, à la place de l'icône</span>
      <div className="image-field">
        {fields.image && <img className="image-preview" alt="" src={macroImageUrl(fields.image)} />}
        <label className="sheet-action image-pick">
          {sending ? "Envoi…" : fields.image ? "Changer d'image" : "Choisir une image"}
          <input id="macro-image" type="file" accept="image/*" disabled={sending} onChange={event => { pick(event.target.files?.[0]); event.target.value = ""; }} />
        </label>
        {fields.image && <button type="button" id="macro-image-remove" className="sheet-action" onClick={() => set("image", "")}>Retirer l'image</button>}
      </div>
    </div>
  );
}

// Le bouton tel qu'il sera : éteint, puis allumé s'il s'allume.
function Preview({ id, draft }: { id?: string; draft: MacroDraft }) {
  const shown = { ...draft, label: draft.label || "Libellé" };
  const lights = draft.mode !== "pulse";
  return (
    <div id={id} className="macro-list macro-preview" aria-hidden="true" inert>
      <MacroFace macro={shown} aria-pressed={lights ? false : undefined} />
      {lights && <MacroFace macro={shown} active aria-pressed />}
    </div>
  );
}

// Ce que dit la ligne « Icône » du choix en cours.
function iconSummary(fields: Fields, lights: boolean) {
  if (fields.image) return "Une image";
  const fallback = fields.action === "app" ? "Celle de l'application" : fields.action === "media" ? "Celle de la touche" : "Aucune";
  const rest = fields.icon.trim() ? iconCaption(fields.icon.trim()) : fallback;
  return lights && fields.iconOn.trim() ? `${rest} · allumé : ${iconCaption(fields.iconOn.trim())}` : rest;
}

// Icône du bouton : une ligne qui résume le choix, et le sélecteur qu'elle ouvre.
function IconField({ fields, set, draft }: FieldsProps & { draft: MacroDraft }) {
  const [picking, setPicking] = useState(false);
  const lights = draft.mode !== "pulse";
  return (
    <div className="field">
      <span>Icône (facultative)</span>
      <button type="button" id="macro-icon-open" className="icon-row" onClick={() => setPicking(true)}>
        <span className="icon-row-marks" aria-hidden="true">
          <span className="macro-chip"><MacroIcon macro={draft} /></span>
          {lights && <span className="macro-chip"><MacroIcon macro={draft} active /></span>}
        </span>
        <span id="macro-icon-summary" className="icon-row-text">{iconSummary(fields, lights)}</span>
        <span className="icon-row-action">Choisir</span>
      </button>
      {picking && (
        <IconPicker
          title="Icône du bouton"
          hint={lights ? "Touche un emplacement, puis une icône. Toucher l'icône choisie la retire." : "Toucher l'icône choisie la retire."}
          icon={fields.icon}
          onIcon={icon => set("icon", icon)}
          iconOn={fields.iconOn}
          onIconOn={lights ? iconOn => set("iconOn", iconOn) : undefined}
          preview={<Preview draft={draft} />}
          image={<ImageField fields={fields} set={set} />}
          onClose={() => setPicking(false)}
        />
      )}
    </div>
  );
}

// Où se trouve le bouton, et ce que fait un appui long dessus.
function PlaceFields({ fields, set, around, holds }: FieldsProps & { around: Surroundings; holds: boolean }) {
  const acts = fields.action !== "label" && fields.action !== "value" && fields.action !== "fader";
  return (
    <>
      {around.pages.length > 0 && (
        <Field label="Page du pavé">
          <select id="macro-page" value={fields.page} onChange={event => set("page", event.target.value)}>
            {around.pages.map(page => <option key={page}>{page}</option>)}
          </select>
        </Field>
      )}
      {acts && (
        <Field label="Appui long (facultatif)">
          <select id="macro-long-press" value={fields.longPress} disabled={holds} onChange={event => set("longPress", event.target.value)}>
            <option value="">Aucune seconde action</option>
            {around.others.map(other => <option key={other.id} value={other.id}>Comme le bouton « {other.label} »</option>)}
          </select>
        </Field>
      )}
      {acts && <Check id="macro-hidden" label="Ne pas afficher ce bouton (réservé à l'appui long d'un autre)" checked={fields.hidden} onChange={hidden => set("hidden", hidden)} />}
    </>
  );
}

function LookFields({ fields, set, groups, holds, draft }: FieldsProps & { groups: string[]; holds: boolean; draft: MacroDraft }) {
  // Une case en direct ou un curseur n'a ni icône, ni état allumé, ni appui à confirmer.
  const live = fields.action === "value" || fields.action === "fader";
  return (
    <>
      {!live && <IconField fields={fields} set={set} draft={draft} />}
      <div className="field">
        <span>Couleur</span>
        <Swatches id="macro-swatches" label="Couleur du bouton" value={fields.color} onPick={color => set("color", color)} />
      </div>
      {!live && (
        <div className="field">
          <span>Couleur quand il est allumé (facultative)</span>
          <Swatches id="macro-swatches-on" label="Couleur du bouton allumé" value={fields.colorOn} onPick={color => set("colorOn", color)} />
        </div>
      )}
      <div className="field-pair">
        {!live && (
          <Field label="Affichage">
            <Select id="macro-display" value={fields.display} options={DISPLAYS} onChange={display => set("display", display)} />
          </Field>
        )}
        <Field label={live ? "Taille du texte" : "Taille de l'icône et du texte"}>
          <Select id="macro-size" value={fields.size} options={SIZES} onChange={size => set("size", size)} />
        </Field>
      </div>
      <Field label="Groupe (facultatif)">
        <input
          id="macro-group"
          type="text"
          maxLength={GROUP_MAX}
          autoComplete="off"
          list="macro-groups"
          placeholder="Intertitre sous lequel ranger le bouton"
          value={fields.group}
          onChange={event => set("group", event.target.value)}
        />
        <datalist id="macro-groups">
          {groups.map(group => <option key={group}>{group}</option>)}
        </datalist>
      </Field>
      {!live && <Check id="macro-wide" label="Double largeur" checked={fields.wide} onChange={wide => set("wide", wide)} />}
      {/* Un bouton maintenu agit dès que le doigt se pose : il n'y a rien à confirmer. */}
      {!live && <Check id="macro-confirm" label="Demander un second appui avant d'agir" checked={fields.confirm} disabled={holds} onChange={confirm => set("confirm", confirm)} />}
    </>
  );
}

// ───────────── Éditeur ─────────────

// Enregistre le bouton, après les vérifications que le navigateur ne fait pas de lui-même.
function saveDraft(draft: MacroDraft, onSaved: () => void) {
  if (!draft.label) return;
  if (draft.channels?.length === 0) {
    showToast("Choisis au moins une voie", "error");
    return;
  }
  if (draft.kind === "route" && !draft.route) {
    showToast("Choisis une sortie", "error");
    return;
  }
  if (draft.kind === "app" && !draft.app) {
    showToast("Choisis une application", "error");
    return;
  }
  post("/api/macros/save", draft).then(() => {
    onSaved();
    showToast(`Bouton « ${draft.label} » ${draft.id ? "modifié" : "ajouté"}`);
  }).catch(report);
}

interface Props {
  macro: Macro | null;   // le bouton à modifier, ou null pour en créer un
  hidden: boolean;
  onClose: () => void;
}

// L'éditeur lit son bouton et ce qui l'entoure une fois, à sa création : l'appelant en
// crée un nouveau (par `key`) à chaque ouverture.
export function MacroEditor({ macro, hidden, onClose }: Props) {
  const [around] = useState(() => readSurroundings(macro));
  const [fields, setFields] = useState(() => initialFields(macro, around));
  const form = useRef<HTMLFormElement>(null);
  const set = useCallback<SetField>((name, value) => setFields(current => ({ ...current, [name]: value })), []);
  const draft = toDraft(macro?.id ?? 0, fields);

  // L'éditeur s'ouvre sur son début, où que la liste ait été laissée.
  useLayoutEffect(() => {
    const body = form.current?.closest(".settings-body");
    if (body && !hidden) body.scrollTop = 0;
  }, [hidden]);

  const chooseApp = (app: PcApp) => setFields(current => ({
    ...current,
    app: app.id,
    // Sans libellé saisi, le bouton prend le nom de l'application.
    label: current.label.trim() ? current.label : app.name.slice(0, LABEL_MAX),
  }));

  const save = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    saveDraft(draft, onClose);
  };
  // Dupliquer enregistre les réglages affichés comme un nouveau bouton ; l'original ne change pas.
  const duplicate = () => {
    if (!draft.label) return;
    const copy = { ...draft, id: 0, label: `${draft.label} (copie)`.slice(0, LABEL_MAX) };
    post("/api/macros/save", copy).then(() => {
      onClose();
      showToast(`Bouton « ${copy.label} » ajouté`);
    }).catch(report);
  };
  const [removeArmed, pressRemove] = useSecondTap();
  const remove = () => {
    if (!macro || !pressRemove()) return;
    post("/api/macros/delete", { id: macro.id }).then(() => {
      onClose();
      showToast(`Bouton « ${macro.label} » retiré`);
    }).catch(report);
  };

  return (
    <form ref={form} id="macro-form" className="macro-editor" hidden={hidden} onSubmit={save}>
      <h3 id="macro-editor-title">{macro ? `Modifier « ${macro.label} »` : "Nouveau bouton"}</h3>
      <Preview id="macro-preview" draft={draft} />
      <Field label="Libellé">
        <input id="macro-label" type="text" maxLength={LABEL_MAX} autoComplete="off" required value={fields.label} onChange={event => set("label", event.target.value)} />
      </Field>
      <Field label="Action">
        <Select id="macro-action" value={fields.action} options={ACTIONS} onChange={action => set("action", action)} />
      </Field>
      <AppFields action={fields.action} chosen={fields.app} onChoose={chooseApp} />
      <ButtonFields fields={fields} set={set} />
      <SceneFields fields={fields} set={set} scenes={around.scenes} />
      <ChannelFields fields={fields} set={set} view={around.view} />
      <MuteFields fields={fields} set={set} />
      <LinkFields fields={fields} set={set} view={around.view} routes={around.routes} />
      <MediaFields fields={fields} set={set} />
      <ValueFields fields={fields} set={set} view={around.view} />
      <FaderFields fields={fields} set={set} view={around.view} />
      <GainFields fields={fields} set={set} />
      <PlaceFields fields={fields} set={set} around={around} holds={draft.mode === "hold"} />
      <LookFields fields={fields} set={set} groups={around.groups} holds={draft.mode === "hold"} draft={draft} />
      <div className="editor-actions">
        {macro && <button type="button" id="macro-delete" data-armed={removeArmed} onClick={remove}>{removeArmed ? "Supprimer ?" : "Supprimer"}</button>}
        {macro && <button type="button" id="macro-duplicate" onClick={duplicate}>Dupliquer</button>}
        <button type="button" id="macro-cancel" onClick={onClose}>Annuler</button>
        <button type="submit" id="macro-submit">{macro ? "Enregistrer" : "Ajouter"}</button>
      </div>
    </form>
  );
}
