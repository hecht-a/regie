import { useEffect, useRef, type ReactNode } from "react";
import { Toast } from "./Toast";

interface Props {
  id: string;
  className: string;
  labelledBy: string;
  open: boolean;
  onClose: () => void;
  children: ReactNode;
}

// Fenêtre modale du navigateur, ouverte et fermée selon `open`.
export function Dialog({ id, className, labelledBy, open, onClose, children }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const pressedOutside = useRef(false);
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    else if (!open && dialog.open) dialog.close();
  }, [open]);
  return (
    <dialog
      ref={ref}
      id={id}
      className={className}
      aria-labelledby={labelledBy}
      onClose={onClose}
      // Un appui en dehors de la fenêtre la ferme, s'il y a commencé : le clic qui suit l'appui
      // ayant ouvert la fenêtre peut retomber à côté d'elle, et ne doit pas la refermer.
      onPointerDown={event => { pressedOutside.current = event.target === event.currentTarget; }}
      onClick={event => {
        if (pressedOutside.current && event.target === event.currentTarget) onClose();
        pressedOutside.current = false;
      }}
    >
      {children}
      {open && <Toast />}
    </dialog>
  );
}
