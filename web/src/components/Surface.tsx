import type { ReactNode } from "react";
import { useConsoleLayout } from "../hooks/useMediaQuery";
import { classes } from "../lib/format";
import { Dialog } from "./Dialog";

interface Props {
  id: string;
  className: string;
  labelledBy: string;
  open: boolean;
  onClose: () => void;
  // Sur tablette : "page" prend la place de la console, "dock" s'ancre sous elle.
  wide: "page" | "dock";
  inert?: boolean;
  children: ReactNode;
}

// Un même contenu, présenté selon l'écran : une fenêtre sur téléphone ; sur tablette, une
// page de la coquille (entre la barre du haut et le bandeau) ou un panneau ancré en bas.
// Rien n'y est modal sur tablette : la barre du haut et le bandeau restent à portée.
export function Surface({ id, className, labelledBy, open, onClose, wide, inert, children }: Props) {
  const tablet = useConsoleLayout();
  if (!tablet) {
    return <Dialog id={id} className={className} labelledBy={labelledBy} open={open} onClose={onClose}>{children}</Dialog>;
  }
  return (
    <section id={id} className={classes(className, wide)} aria-labelledby={labelledBy} hidden={!open} inert={inert}>
      {children}
    </section>
  );
}
