import { useEffect, useMemo, useRef, useState, type KeyboardEvent as FieldKeyboardEvent } from "react";
import { flushSync } from "react-dom";
import { search, type SearchResult } from "../lib/search";
import { goTo } from "../lib/searchGo";
import { useStore } from "../store";
import { Glyph } from "./Glyph";

const FIELD_ID = "search-field";
const optionId = (position: number) => `search-result-${position}`;

// La liste des résultats, sous le champ. Entrée ouvre le premier, ou celui choisi aux flèches.
function SearchPanel({ close }: { close: () => void }) {
  const server = useStore(state => state.server);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const sections = useMemo(() => search(server, query), [server, query]);
  const flat = sections.flatMap(section => section.results);
  const current = Math.min(active, flat.length - 1);

  const open = (result: SearchResult) => {
    close();
    goTo(result.target);
  };
  const keys = (event: FieldKeyboardEvent) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (flat.length > 0) setActive((current + (event.key === "ArrowDown" ? 1 : flat.length - 1)) % flat.length);
    } else if (event.key === "Enter" && flat[current]) {
      event.preventDefault();
      open(flat[current]);
    }
  };

  let position = -1;
  return (
    <div id="search-panel" className="search-panel" role="dialog" aria-label="Recherche">
      <label className="search-field">
        <Glyph name="search" outline />
        <input
          id={FIELD_ID}
          type="search"
          role="combobox"
          aria-expanded={flat.length > 0}
          aria-controls="search-results"
          aria-activedescendant={flat.length > 0 ? optionId(current) : undefined}
          aria-label="Chercher un bouton, une voie, une scène ou un réglage"
          placeholder="Chercher un bouton, une voie, un réglage…"
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="off"
          spellCheck={false}
          enterKeyHint="go"
          value={query}
          onChange={event => { setQuery(event.target.value); setActive(0); }}
          onKeyDown={keys}
        />
      </label>
      <div id="search-results" className="search-results" role="listbox" aria-label="Résultats">
        {sections.map(section => (
          <div key={section.group} role="group" aria-label={section.caption} data-group={section.group}>
            <span className="search-caption" aria-hidden="true">{section.caption}</span>
            {section.results.map(result => {
              position += 1;
              return (
                <button key={result.key} type="button" role="option" id={optionId(position)} className="search-result" aria-selected={position === current} onClick={() => open(result)}>
                  <Glyph name={result.icon} outline />
                  <span>{result.label}</span>
                  <small>{result.hint}</small>
                </button>
              );
            })}
          </div>
        ))}
      </div>
      {query.trim() === ""
        ? <p className="search-note">Un bouton, une voie, une scène, un périphérique ou un réglage : le résultat t'y amène, sans rien déclencher.</p>
        : flat.length === 0 && <p id="search-empty" className="search-note" role="status">Rien ne correspond à « {query.trim()} ».</p>}
    </div>
  );
}

// La loupe de la barre du haut, sur tablette. Un appui ailleurs, ou Échap, referme la recherche.
export function Search() {
  const blocked = useStore(state => state.stale || state.locked);
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && !root.current?.contains(event.target)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => { if (event.key === "Escape") setOpen(false); };
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);

  const toggle = () => {
    if (open) {
      setOpen(false);
      return;
    }
    // Le champ doit exister avant la fin de l'appui : Safari n'ouvre le clavier que pour un
    // champ activé pendant le geste lui-même.
    flushSync(() => setOpen(true));
    document.getElementById(FIELD_ID)?.focus();
  };

  return (
    <div ref={root} className="search">
      <button type="button" id="search-open" className="icon-button" aria-label="Chercher" aria-expanded={open} aria-controls="search-panel" disabled={blocked} onClick={toggle}>
        <Glyph name="search" outline />
      </button>
      {open && !blocked && <SearchPanel close={() => setOpen(false)} />}
    </div>
  );
}
