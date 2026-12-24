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
      // Un appui en dehors de la fenêtre la ferme.
      onClick={event => { if (event.target === event.currentTarget) onClose(); }}
    >
      {children}
      {open && <Toast />}
    </dialog>
  );
}
