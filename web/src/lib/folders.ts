import type { Macro } from "../types";

// Dossiers du pavé : un bouton rangé dans un dossier n'a plus de case à lui, il ne se
// montre que dans le cadre de son dossier ouvert.

// Le dossier où chaque bouton rangé se trouve, par identifiant de bouton.
export function foldersOf(macros: readonly Macro[]): Map<number, Macro> {
  const folders = new Map<number, Macro>();
  for (const macro of macros) {
    if (macro.kind !== "folder") continue;
    for (const id of macro.items ?? []) folders.set(id, macro);
  }
  return folders;
}

// Les boutons qui ont leur place sur le pavé ou dans la liste : ni masqués, ni rangés dans
// un dossier, ni en sommeil (sauf pendant le rangement, où un bouton conditionnel doit
// rester à portée pour être déplacé ou modifié).
export function placedMacros(macros: readonly Macro[], withDormant = false): Macro[] {
  const folders = foldersOf(macros);
  return macros.filter(macro => !macro.hidden && !folders.has(macro.id) && (withDormant || !macro.dormant));
}

// Les boutons d'un dossier, dans son ordre ; ceux qui sont en sommeil n'y sont pas.
export function folderItems(folder: Macro, macros: readonly Macro[]): Macro[] {
  return (folder.items ?? []).flatMap(id => {
    const item = macros.find(macro => macro.id === id);
    return item && !item.dormant ? [item] : [];
  });
}

export const FOLDER_ITEMS_MAX = 16;   // comme sur le PC
export const folderCount = (items: number) => `${items} bouton${items > 1 ? "s" : ""}`;
export const NEW_FOLDER_LABEL = "Dossier";

// Ce qu'un bouton lâché sur un autre, pendant le rangement du pavé, peut en faire : le
// ranger dans ce dossier, ou créer un dossier qui les réunit. Un dossier ou un titre de
// zone ne se rangent pas ; un dossier plein ne prend plus rien.
export type Nesting = "into" | "new";
const nests = (macro: Macro) => macro.kind !== "folder" && macro.kind !== "label";
export function nestingOf(dragged: Macro, target: Macro): Nesting | null {
  if (dragged.id === target.id || !nests(dragged)) return null;
  if (target.kind === "folder") return (target.items?.length ?? 0) < FOLDER_ITEMS_MAX ? "into" : null;
  return nests(target) ? "new" : null;
}
