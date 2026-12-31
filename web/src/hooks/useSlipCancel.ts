import { useEffect } from "react";

// Un doigt posé par erreur sur un bouton peut se reprendre : glissé hors du bouton puis
// relâché, il ne déclenche rien (revenu dessus avant de relâcher, si). Le navigateur le fait
// de lui-même à la souris ; au doigt, il envoie parfois le clic quand même.
// Les boutons qu'on maintient (appuyer pour parler) agissent dès l'appui : ils ne sont pas
// concernés, pas plus que les curseurs.

const TARGETS = "button.macro, .live-scenes button, .choice-options button, .folder-frame-head, button.mute, button.solo, .rest-keys button";
const MARGIN_PX = 6;            // tolérance autour du bouton
const CLICK_AFTER_UP_MS = 700;  // le clic suit le relâchement, parfois avec un délai (Safari)

interface Press { target: HTMLElement; pointer: number; outside: boolean; endedAt: number }

export function useSlipCancel() {
  useEffect(() => {
    let press: Press | null = null;
    const outside = (target: HTMLElement, event: PointerEvent) => {
      const box = target.getBoundingClientRect();
      return event.clientX < box.left - MARGIN_PX || event.clientX > box.right + MARGIN_PX
        || event.clientY < box.top - MARGIN_PX || event.clientY > box.bottom + MARGIN_PX;
    };
    // L'allure enfoncée suit : elle se relâche quand le doigt sort du bouton.
    const show = (current: Press) => {
      if (current.outside) current.target.dataset.slipped = "true";
      else delete current.target.dataset.slipped;
    };
    const onDown = (event: PointerEvent) => {
      const target = event.target instanceof Element ? event.target.closest<HTMLElement>(TARGETS) : null;
      if (press) delete press.target.dataset.slipped;
      press = target ? { target, pointer: event.pointerId, outside: false, endedAt: 0 } : null;
    };
    const onMove = (event: PointerEvent) => {
      if (!press || press.pointer !== event.pointerId || press.endedAt !== 0) return;
      const now = outside(press.target, event);
      if (now === press.outside) return;
      press.outside = now;
      show(press);
    };
    const onUp = (event: PointerEvent) => {
      if (!press || press.pointer !== event.pointerId) return;
      press.outside = outside(press.target, event);
      press.endedAt = performance.now();
      delete press.target.dataset.slipped;
    };
    const onCancel = (event: PointerEvent) => {
      if (!press || press.pointer !== event.pointerId) return;
      delete press.target.dataset.slipped;
      press = null;
    };
    // Avant React : le clic d'un appui relâché dehors s'arrête ici.
    const onClick = (event: MouseEvent) => {
      const slipped = press !== null && press.outside && performance.now() - press.endedAt < CLICK_AFTER_UP_MS
        && event.target instanceof Node && press.target.contains(event.target);
      if (!slipped) return;
      press = null;
      event.stopPropagation();
      event.preventDefault();
    };
    document.addEventListener("pointerdown", onDown, true);
    document.addEventListener("pointermove", onMove, true);
    document.addEventListener("pointerup", onUp, true);
    document.addEventListener("pointercancel", onCancel, true);
    document.addEventListener("click", onClick, true);
    return () => {
      document.removeEventListener("pointerdown", onDown, true);
      document.removeEventListener("pointermove", onMove, true);
      document.removeEventListener("pointerup", onUp, true);
      document.removeEventListener("pointercancel", onCancel, true);
      document.removeEventListener("click", onClick, true);
    };
  }, []);
}
