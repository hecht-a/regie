import type { Channel } from "../types";
import { iconName } from "./icons";

export const GAIN_MIN = -60;
export const GAIN_MAX = 12;
export const GAIN_RANGE = GAIN_MAX - GAIN_MIN;

export const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));
export const roundGain = (gain: number) => Math.round(clamp(gain, GAIN_MIN, GAIN_MAX) * 10) / 10;
// Position d'un niveau sur la course d'un fader, de 0 (en bas) à 1 (en haut).
export const toFraction = (decibels: number) => (clamp(decibels, GAIN_MIN, GAIN_MAX) - GAIN_MIN) / GAIN_RANGE;
// Le nom d'une voie en toutes lettres : son émoji, s'il y en a un, puis son nom. Une icône
// de Régie ne s'écrit pas : c'est ChannelName qui la dessine, là où il y a la place.
export const displayName = (channel: Channel) => `${channel.icon && !iconName(channel.icon) ? `${channel.icon} ` : ""}${channel.label || channel.name}`;
// Nom d'origine de la voie, affiché en petit quand elle porte un libellé.
export const originalName = (channel: Channel) => (channel.label ? channel.name : "");

export function formatNumber(gain: number) {
  const text = Math.abs(gain).toLocaleString("fr-FR", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const sign = gain > 0 ? "+" : gain < 0 ? "−" : "";
  return `${sign}${text}`;
}

export const formatGain = (gain: number) => `${formatNumber(gain)} dB`;

// Une durée de lecture, comme sur un lecteur : « 3:07 », ou « 1:02:45 » au-delà de l'heure.
export function formatClock(milliseconds: number): string {
  const total = Math.max(0, Math.floor(milliseconds / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = String(total % 60).padStart(2, "0");
  return hours > 0 ? `${hours}:${String(minutes).padStart(2, "0")}:${seconds}` : `${minutes}:${seconds}`;
}
// Niveau d'envoi ou de retour d'un effet, de 0 à 10, sans unité comme dans Voicemeeter.
export const formatLevel = (level: number) => level.toLocaleString("fr-FR", { minimumFractionDigits: 1, maximumFractionDigits: 1 });

// Sans accents ni majuscules, pour que « echecs » trouve « Échecs ».
export const searchKey = (text: string) => text.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();

// Déplace un élément d'une liste, sans toucher à la liste d'origine.
export function moveItem<T>(list: readonly T[], from: number, to: number): T[] {
  const moved = [...list];
  moved.splice(to, 0, ...moved.splice(from, 1));
  return moved;
}

// Assemble des noms de classes, en ignorant ceux dont la condition est fausse.
export const classes = (...names: (string | false | null | undefined)[]) => names.filter(Boolean).join(" ");
