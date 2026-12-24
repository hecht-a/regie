// Formes des données échangées avec le serveur (voir mixer.go et config.go).

export type Bank = "strips" | "buses";
export type Target = "strip" | "bus";

export interface Channel {
  name: string;
  label: string;
  group: string;
  gain: number;
  mute: boolean;
  solo: boolean;
  hidden: boolean;
  color: string;
  routes?: boolean[];   // envois vers les sorties, pour une entrée
}

export type MacroMode = "pulse" | "toggle" | "hold";
export type MacroKind = "" | "scene" | "mute" | "gain" | "app";

export interface ChannelRef {
  target: Target;
  index: number;
}

// Ce que fait et à quoi ressemble un bouton macro, sans son identité ni son état.
export interface MacroShape {
  index?: number;        // numéro du bouton dans MacroButtons
  label: string;
  mode: MacroMode;
  kind?: MacroKind;
  scene?: string;
  channels?: ChannelRef[];
  gain?: number;
  app?: string;          // identifiant d'un raccourci du menu Démarrer du PC
  color?: string;
  icon?: string;
  wide?: boolean;
  group?: string;
  confirm?: boolean;
}

export interface Macro extends MacroShape {
  id: number;
  on: boolean;
}

export interface MixerState {
  connected: boolean;
  title: string;
  version: string;
  stripOrder: number[];
  busOrder: number[];
  routes: string[];      // noms des sorties, dans l'ordre des envois (A1, A2… B1…)
  scenes: string[];
  macros: Macro[];
  strips: Channel[];
  buses: Channel[];
}

// Niveaux des VU-mètres, en dixièmes de dB.
export interface Levels {
  s: number[];
  b: number[];
}

export interface PcApp {
  id: string;
  name: string;
}

export interface UpdateStatus {
  current: string;
  latest: string;
  enabled: boolean;
  available: boolean;
  reason: string;
  error: string;
}

export interface PairingLink {
  url: string;
  qr?: string[];         // lignes de '0' et de '1'
}

export const TARGETS: Record<Bank, Target> = { strips: "strip", buses: "bus" };
export const BANK_CAPTIONS: Record<Bank, string> = { strips: "Entrées", buses: "Sorties" };
