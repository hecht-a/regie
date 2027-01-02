import { flushSync } from "react-dom";
import { currentPage, getState, type Page } from "../store";
import { motionAllowed } from "./motion";

// Passages animés d'un état de l'écran à l'autre, par les transitions de vue du navigateur :
// il photographie l'écran, laisse React le changer, puis anime de l'un à l'autre. Sans elles
// (navigateur ancien), animations coupées ou mouvement réduit sur l'appareil, le changement
// est immédiat.

// Ordre des pages, celui des onglets du bandeau et des vues du mixage : il donne le sens du glissement.
const PAGE_ORDER: readonly Page[] = ["pad", "console", "patch", "apps", "scenes", "settings"];
const MORPH_NAME = "morph";
const THEME_SWEEP_MS = 450;
// Le pavé ne redessine ses cases qu'après avoir mesuré sa largeur : on leur laisse ce délai.
const MORPH_WAIT_MS = 30;
const MORPH_TRIES = 5;
const pause = (ms: number) => new Promise<void>(resolve => { window.setTimeout(resolve, ms); });

interface Steps {
  before?: () => void;   // avant la photo de l'écran de départ
  after?: () => void | Promise<void>;   // une fois l'écran changé
  done?: () => void;     // l'animation finie, ou abandonnée
}

// La feuille de style lit le passage en cours sur la page entière.
function run(kind: "page" | "theme", update: () => void, steps: Steps = {}): ViewTransition | null {
  const root = document.documentElement;
  if (!motionAllowed() || !("startViewTransition" in document) || root.dataset.transition) {
    update();
    return null;
  }
  root.dataset.transition = kind;
  steps.before?.();
  const transition = document.startViewTransition(async () => {
    flushSync(update);
    await steps.after?.();
  });
  const clear = () => {
    delete root.dataset.transition;
    delete root.dataset.way;
    steps.done?.();
  };
  transition.finished.then(clear, clear);
  // Un passage abandonné (la page demandée était déjà là) n'est pas une erreur.
  transition.ready.catch(() => {});
  return transition;
}

// Un élément de l'écran de départ qui devient un élément de l'écran d'arrivée.
export interface Morph {
  from: () => HTMLElement | null;
  to: () => HTMLElement | null;
}

// Change de page : l'ancienne s'efface du côté de l'onglet quitté, la nouvelle arrive d'en face.
export function glide(update: () => void, morph?: Morph) {
  const from = currentPage(getState());
  const named: HTMLElement[] = [];
  const name = (element: HTMLElement | null | undefined) => {
    if (!element) return;
    element.style.viewTransitionName = MORPH_NAME;
    named.push(element);
  };
  const unname = () => { for (const element of named.splice(0)) element.style.viewTransitionName = ""; };
  let moved = true;
  const transition = run("page", update, {
    before: () => name(morph?.from()),
    after: async () => {
      unname();
      const to = currentPage(getState());
      moved = to !== from;
      document.documentElement.dataset.way = PAGE_ORDER.indexOf(to) < PAGE_ORDER.indexOf(from) ? "back" : "next";
      if (!moved || !morph) return;
      let target = morph.to();
      for (let tries = 0; !target && tries < MORPH_TRIES; tries += 1) {
        await pause(MORPH_WAIT_MS);
        target = morph.to();
      }
      name(target);
    },
    done: unname,
  });
  // Rien n'a bougé (la page demandée était déjà là) : pas d'animation.
  transition?.updateCallbackDone.then(() => { if (!moved) transition.skipTransition(); }, () => {});
}

// Change l'allure de l'écran entier : la nouvelle s'étend en cercle depuis l'élément touché.
export function sweep(update: () => void, origin: Element) {
  const box = origin.getBoundingClientRect();
  const x = box.left + box.width / 2;
  const y = box.top + box.height / 2;
  const radius = Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y));
  const transition = run("theme", update);
  transition?.ready.then(() => {
    document.documentElement.animate(
      { clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${radius}px at ${x}px ${y}px)`] },
      { duration: THEME_SWEEP_MS, easing: "cubic-bezier(0.3, 0, 0.2, 1)", pseudoElement: "::view-transition-new(root)" },
    );
  }, () => {});
}
