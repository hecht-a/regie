// Clavier virtuel. Sur tablette, l'ouverture du clavier dans une fenêtre fait remonter
// toute la page, et Safari ne la redescend pas toujours à la fermeture. On tient donc la
// page immobile (styles), on cale les fenêtres dans la zone restée visible, et on recale
// la page dès que le clavier se referme ou qu'un champ perd le focus.
//
// Safari ne prévient pas toujours quand le clavier se referme : la zone visible qu'il
// annonce peut rester celle du clavier ouvert, et la fenêtre resterait toute petite. Deux
// garde-fous : sans champ de saisie en cours et visible, il n'y a pas de clavier, quoi
// qu'en dise Safari ; et tant qu'un champ est en cours de saisie, la zone visible est
// remesurée régulièrement au lieu d'attendre un signal qui peut manquer.

const KEYBOARD_MIN_HEIGHT_PX = 120;   // zone visible réduite d'au moins autant : le clavier est ouvert
const FOCUS_SETTLE_MS = 100;          // le temps que le focus passe d'un champ à un autre
const KEYBOARD_SLIDE_MS = 450;        // le temps que le clavier finisse de glisser
const TYPING_CHECK_MS = 300;          // entre deux mesures tant qu'un champ est en cours de saisie

// Types de champ qui ne font pas sortir le clavier.
const NO_KEYBOARD_TYPES = new Set(["range", "checkbox", "radio", "color", "button", "submit", "reset", "file", "image", "hidden"]);

function resetPageScroll() {
  if (window.scrollX !== 0 || window.scrollY !== 0) window.scrollTo(0, 0);
}

// Un champ où l'on tape.
function isTextField(element: Element | null): element is HTMLInputElement | HTMLTextAreaElement {
  if (element instanceof HTMLTextAreaElement) return true;
  return element instanceof HTMLInputElement && !NO_KEYBOARD_TYPES.has(element.type);
}

// Lui seul peut tenir le clavier ouvert, et seulement s'il est à l'écran et utilisable :
// Safari laisse le focus à un champ qu'on vient de masquer ou de désactiver (l'étape d'un
// formulaire qu'on quitte en touchant un bouton, qui ne prend pas le focus), alors que le
// clavier, lui, s'est refermé.
function isTyping(element: Element | null) {
  return isTextField(element) && !element.matches(":disabled") && element.getClientRects().length > 0;
}

export function setupKeyboard() {
  const viewport = window.visualViewport;
  if (!viewport) return;
  const root = document.documentElement;
  let typingCheck: ReturnType<typeof setInterval> | undefined;

  const update = () => {
    const active = document.activeElement;
    const typing = isTyping(active);
    // Un champ masqué ne garde pas le focus : le prochain appui repart d'un état net.
    if (!typing && isTextField(active)) active.blur();
    const open = typing && window.innerHeight - viewport.height > KEYBOARD_MIN_HEIGHT_PX;
    if (open) {
      root.style.setProperty("--visible-height", `${viewport.height}px`);
      root.style.setProperty("--visible-top", `${viewport.offsetTop}px`);
      root.style.setProperty("--keyboard-inset", `${Math.max(0, root.clientHeight - viewport.offsetTop - viewport.height)}px`);
    } else {
      // Clavier fermé : les fenêtres reprennent toute la hauteur de l'écran.
      for (const name of ["--visible-height", "--visible-top", "--keyboard-inset"]) root.style.removeProperty(name);
    }
    document.body.dataset.keyboard = String(open);
    if (open) document.activeElement?.scrollIntoView({ block: "nearest" });
    else resetPageScroll();
    // La mesure régulière ne tourne que pendant une saisie.
    if (typing && typingCheck === undefined) typingCheck = setInterval(update, TYPING_CHECK_MS);
    if (!typing && typingCheck !== undefined) {
      clearInterval(typingCheck);
      typingCheck = undefined;
    }
  };
  // Le focus vient de bouger : on mesure une fois qu'il s'est posé, puis une fois le
  // clavier arrivé au bout de sa course.
  const updateSoon = () => {
    setTimeout(update, FOCUS_SETTLE_MS);
    setTimeout(update, KEYBOARD_SLIDE_MS);
  };
  viewport.addEventListener("resize", update);
  viewport.addEventListener("scroll", update);
  window.addEventListener("resize", update);
  document.addEventListener("focusin", updateSoon);
  document.addEventListener("focusout", updateSoon);
  update();
}
