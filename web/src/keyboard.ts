// Clavier virtuel. Sur tablette, l'ouverture du clavier dans une fenêtre fait remonter
// toute la page, et Safari ne la redescend pas toujours à la fermeture. On tient donc la
// page immobile (styles), on cale les fenêtres dans la zone restée visible, et on recale
// la page dès que le clavier se referme ou qu'un champ perd le focus.

const KEYBOARD_MIN_HEIGHT_PX = 120;   // zone visible réduite d'au moins autant : le clavier est ouvert
const FOCUS_SETTLE_MS = 100;

function resetPageScroll() {
  if (window.scrollX !== 0 || window.scrollY !== 0) window.scrollTo(0, 0);
}

export function setupKeyboard() {
  const viewport = window.visualViewport;
  if (!viewport) return;
  const root = document.documentElement;
  const update = () => {
    const open = window.innerHeight - viewport.height > KEYBOARD_MIN_HEIGHT_PX;
    root.style.setProperty("--visible-height", `${viewport.height}px`);
    root.style.setProperty("--visible-top", `${viewport.offsetTop}px`);
    root.style.setProperty("--keyboard-inset", `${Math.max(0, root.clientHeight - viewport.offsetTop - viewport.height)}px`);
    document.body.dataset.keyboard = String(open);
    if (open) document.activeElement?.scrollIntoView({ block: "nearest" });
    else resetPageScroll();
  };
  viewport.addEventListener("resize", update);
  viewport.addEventListener("scroll", update);
  const isTextField = (element: Element | null) => element?.matches("input, select, textarea") ?? false;
  document.addEventListener("focusout", () => {
    // Laisse le temps au focus de passer à un autre champ avant de conclure.
    setTimeout(() => { if (!isTextField(document.activeElement)) resetPageScroll(); }, FOCUS_SETTLE_MS);
  });
  update();
}
