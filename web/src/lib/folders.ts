import type { Macro } from "../types";

// Dossiers du pavé : un bouton rangé dans un dossier n'a plus de case à lui, il ne se
// montre que lorsque son dossier est déplié.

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
