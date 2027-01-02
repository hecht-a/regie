import { getState } from "../store";

// Petits mouvements joués à la main sur un élément : la naissance d'un bouton, sa disparition.
// Animations coupées dans Régie ou mouvement réduit sur l'appareil : rien ne bouge.

const REDUCED_MOTION = "(prefers-reduced-motion: reduce)";
const POP_MS = 320;
const POP_TRIES = 8;
const SHRINK_MS = 180;
const COLLAPSE_MS = 160;
const SMALL = 0.6;
const SPRING = "cubic-bezier(0.34, 1.56, 0.64, 1)";

export const motionAllowed = () => getState().animations && !window.matchMedia(REDUCED_MOTION).matches;

// Un élément qui vient d'apparaître pousse à sa place. La grille du pavé ne dessine une
// nouvelle case qu'un instant après l'avoir reçue : on la cherche sur quelques images.
export function popIn(find: () => Element | null | undefined, tries = POP_TRIES) {
  if (!motionAllowed()) return;
  const element = find();
  if (element) element.animate([{ opacity: 0, scale: SMALL }, { opacity: 1, scale: 1 }], { duration: POP_MS, easing: SPRING });
  else if (tries > 0) requestAnimationFrame(() => popIn(find, tries - 1));
}

// Des éléments sur le point d'être supprimés rétrécissent et s'effacent ; avec `collapse`, leur
// place se referme ensuite, et les voisins glissent. La promesse rend de quoi tout remettre
// en l'état si la suppression échoue : sinon, React retire lui-même les éléments.
export async function shrinkOut(elements: readonly (HTMLElement | null)[], collapse = false): Promise<() => void> {
  const present = elements.filter(element => element !== null);
  if (present.length === 0 || !motionAllowed()) return () => {};
  const animations = present.map(element => element.animate(
    [{ opacity: 1, scale: 1 }, { opacity: 0, scale: SMALL }],
    { duration: SHRINK_MS, easing: "ease-in", fill: "forwards" },
  ));
  await Promise.all(animations.map(animation => animation.finished));
  if (collapse) {
    const closing = present.map(element => {
      element.style.overflow = "hidden";
      return element.animate(
        [{ height: `${element.offsetHeight}px` }, { height: "0px", minHeight: "0px", paddingBlock: "0px", marginBlock: "0px", borderBlockWidth: "0px" }],
        { duration: COLLAPSE_MS, easing: "ease-out", fill: "forwards" },
      );
    });
    animations.push(...closing);
    await Promise.all(closing.map(animation => animation.finished));
  }
  return () => {
    for (const animation of animations) animation.cancel();
    for (const element of present) element.style.overflow = "";
  };
}

// Un bouton vient de changer d'allure sous le doigt : son ancienne couleur se retire en
// cercle depuis le point touché, et découvre la nouvelle. Un disque sans couleur grandit à
// cet endroit ; son ombre, très large, porte l'ancienne couleur tout autour.
const SPREAD_MS = 380;

export function spreadFrom(host: HTMLElement, x: number, y: number, oldColor: string) {
  if (!motionAllowed()) return;
  const box = host.getBoundingClientRect();
  const reach = 2 * Math.hypot(Math.max(x, box.width - x), Math.max(y, box.height - y));
  const hole = document.createElement("span");
  hole.className = "press-spread";
  hole.setAttribute("aria-hidden", "true");
  hole.style.left = `${x}px`;
  hole.style.top = `${y}px`;
  hole.style.boxShadow = `0 0 0 ${Math.ceil(box.width + box.height)}px ${oldColor}`;
  host.classList.add("is-spreading");
  host.prepend(hole);
  const clear = () => {
    hole.remove();
    if (!host.querySelector(":scope > .press-spread")) host.classList.remove("is-spreading");
  };
  hole.animate([{ width: "0px", height: "0px" }, { width: `${reach}px`, height: `${reach}px` }], { duration: SPREAD_MS, easing: "cubic-bezier(0.3, 0, 0.2, 1)" })
    .finished.then(clear, clear);
}

const SCROLLS = /auto|scroll/;

// Amène un élément au milieu des conteneurs faits pour défiler, et d'eux seuls.
// scrollIntoView déplacerait aussi le document lui-même, que l'iPad laisse glisser sous
// l'appli : tout l'écran remonterait, en laissant un vide en bas.
export function reveal(element: Element) {
  const boxes: HTMLElement[] = [];
  for (let box = element.parentElement; box && box !== document.body; box = box.parentElement) {
    const style = getComputedStyle(box);
    if ((SCROLLS.test(style.overflowY) && box.scrollHeight > box.clientHeight) || (SCROLLS.test(style.overflowX) && box.scrollWidth > box.clientWidth)) boxes.push(box);
  }
  // Un seul conteneur : le glissement peut être doux. Emboîtés, chacun se règle sur la
  // place que le précédent vient de donner, donc sans attendre.
  const behavior = boxes.length === 1 && motionAllowed() ? "smooth" : "auto";
  for (const box of boxes) {
    const target = element.getBoundingClientRect();
    const frame = box.getBoundingClientRect();
    const style = getComputedStyle(box);
    box.scrollBy({
      top: SCROLLS.test(style.overflowY) ? target.top + target.height / 2 - (frame.top + frame.height / 2) : 0,
      left: SCROLLS.test(style.overflowX) ? target.left + target.width / 2 - (frame.left + frame.width / 2) : 0,
      behavior,
    });
  }
}

const FOUND_MS = 1800;      // durée du repère posé sur ce que la recherche a trouvé
const FOUND_TRIES = 60;     // la page d'arrivée se dessine en quelques images

// Montre ce qu'on vient de chercher : l'élément est amené à l'écran et cerclé un instant.
// Il peut n'apparaître qu'après un changement de page : on le cherche sur quelques images.
export function pointAt(find: () => Element | null | undefined, tries = FOUND_TRIES) {
  const element = find();
  if (!element || element.getClientRects().length === 0) {
    if (tries > 0) requestAnimationFrame(() => pointAt(find, tries - 1));
    return;
  }
  reveal(element);
  element.setAttribute("data-found", "true");
  setTimeout(() => element.removeAttribute("data-found"), FOUND_MS);
}
