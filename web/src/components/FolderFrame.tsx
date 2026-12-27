import type { CSSProperties } from "react";
import { usePagePalette } from "../hooks/usePagePalette";
import { colorProps } from "../lib/color";
import { folderCount } from "../lib/folders";
import { frameSpan } from "../lib/macroGrid";
import type { Macro } from "../types";
import { toggleFolder } from "../ui";
import { Glyph } from "./Glyph";
import { MacroButton, MacroIcon } from "./MacroButton";

// Un dossier ouvert sur le pavé : un cadre à sa couleur, posé sur la grille, qui montre ses
// boutons sous une ligne de titre. Toucher le titre le replie en pile.
export function FolderFrame({ folder, items, columns }: { folder: Macro; items: Macro[]; columns: number }) {
  const palette = usePagePalette(folder.page);
  const { style, ...color } = colorProps(folder.color);
  return (
    <div className="folder-frame" role="group" aria-label={`Dossier ${folder.label}`} data-palette={palette} {...color} style={{ ...style, "--columns": columns } as CSSProperties}>
      <button type="button" className="folder-frame-head" aria-expanded="true" onClick={() => toggleFolder(folder.id)}>
        <span className="folder-frame-icon"><MacroIcon macro={folder} /></span>
        <strong>{folder.label}</strong>
        <small>{folderCount(items.length)}</small>
        <Glyph name="chevron-up" />
      </button>
      <div className="folder-frame-items">
        {items.map(item => (
          <div key={item.id} className="macro-cell" data-id={item.id} data-folder-item="true" style={{ gridColumn: `span ${frameSpan(item, columns)}` }}>
            <MacroButton macro={item} />
          </div>
        ))}
      </div>
    </div>
  );
}
