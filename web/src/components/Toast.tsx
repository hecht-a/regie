import { useStore } from "../store";

// Message bref en bas de l'écran. Une fenêtre ouverte passe au-dessus du reste de la
// page : le message est alors rendu dans cette fenêtre, pour rester visible.
export function Toast() {
  const toast = useStore(state => state.toast);
  return <p id="toast" className="toast" role="status" data-kind={toast?.kind} hidden={!toast}>{toast?.text}</p>;
}
