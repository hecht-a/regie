import { StarLight } from "../bits/StarLight";
import { useCalm } from "../hooks/useCalm";

// Le trait de lumière qui fait le tour d'un bouton allumé. À poser en dernier dans le
// bouton : il en prend la taille, l'arrondi et l'encre. Animations éteintes, rien ne tourne.
export function ActiveLight() {
  const calm = useCalm();
  if (calm) return null;
  return <StarLight thickness={2} duration={5} glow={0.5} trailLength={0.35} />;
}
