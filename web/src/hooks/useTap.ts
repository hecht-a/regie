import { useRef, type MouseEvent, type PointerEvent, type TouchEvent } from "react";

const TAP_SLACK_PX = 6;   // en dessous, un appui qui a un peu bougé reste un appui

// Reconnaît un appui sans glissé, au relâchement, sur un élément qui sert aussi de poignée
// de glissé. Le clic du navigateur ne peut pas servir : juste après un glissé, il n'en
// envoie pas pour l'appui suivant. Seul le clavier passe par lui.
export function useTap(onTap: () => void, slack = TAP_SLACK_PX) {
  const pressedAt = useRef<{ x: number; y: number } | null>(null);
  return {
    onPointerDown: (event: PointerEvent) => { pressedAt.current = { x: event.clientX, y: event.clientY }; },
    onPointerUp: (event: PointerEvent) => {
      const start = pressedAt.current;
      pressedAt.current = null;
      if (start && Math.hypot(event.clientX - start.x, event.clientY - start.y) < slack) onTap();
    },
    onPointerCancel: () => { pressedAt.current = null; },
    // Après un appui au doigt, le navigateur rejoue des événements de souris au même endroit :
    // ils retomberaient sur ce que l'appui vient d'ouvrir. On les annule ici.
    onTouchEnd: (event: TouchEvent) => { if (event.cancelable) event.preventDefault(); },
    onClick: (event: MouseEvent) => { if (event.detail === 0) onTap(); },
  };
}
