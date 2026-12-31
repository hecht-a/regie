import { useEffect } from "react";
import { spreadFrom } from "../lib/motion";

// Un bouton qui s'allume ou s'éteint sous le doigt le montre depuis le point touché : la
// coupure d'une voie se propage, au lieu de changer d'un bloc. Le doigt se pose, on retient où
// et de quelle couleur était le bouton ; si son état change peu après, la couleur se retire.

const TARGETS = "button.macro[aria-pressed], button.mute[aria-pressed]";
const WATCH_MS = 900;
const CLEAR = /^rgba?\(0, 0, 0, 0\)$|^transparent$/;

export function usePressSpread(enabled: boolean) {
  useEffect(() => {
    if (!enabled) return;
    let watcher: MutationObserver | null = null;
    let timer = 0;
    const stop = () => {
      watcher?.disconnect();
      watcher = null;
      window.clearTimeout(timer);
    };
    const onDown = (event: PointerEvent) => {
      const target = event.target instanceof Element ? event.target.closest<HTMLElement>(TARGETS) : null;
      if (!target) return;
      stop();
      const before = target.getAttribute("aria-pressed");
      const color = getComputedStyle(target).backgroundColor;
      if (CLEAR.test(color)) return;
      const box = target.getBoundingClientRect();
      const x = event.clientX - box.left;
      const y = event.clientY - box.top;
      watcher = new MutationObserver(() => {
        if (target.getAttribute("aria-pressed") === before) return;
        stop();
        spreadFrom(target, x, y, color);
      });
      watcher.observe(target, { attributes: true, attributeFilter: ["aria-pressed"] });
      timer = window.setTimeout(stop, WATCH_MS);
    };
    document.addEventListener("pointerdown", onDown);
    return () => {
      stop();
      document.removeEventListener("pointerdown", onDown);
    };
  }, [enabled]);
}
