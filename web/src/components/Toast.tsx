import { useEffect, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { useCalm } from "../hooks/useCalm";
import { useStore, type ToastMessage } from "../store";
import { dismissToast } from "../ui";

// Messages brefs en bas de l'écran, empilés : le plus récent en bas. Chacun s'en va seul au
// bout de sa durée, ou tout de suite si on le touche ou le chasse d'un glissé de côté.
// Une fenêtre ouverte passe au-dessus du reste de la page : les messages sont alors rendus
// dans cette fenêtre, pour rester visibles.

const FLING_OFFSET_PX = 60;
const FLING_SPEED = 400;      // pixels par seconde
const FLING_TRAVEL_PX = 260;

interface MessageProps { toast: ToastMessage; newest: boolean }

// Le message le plus récent garde l'identifiant « toast ».
const identity = ({ toast, newest }: MessageProps) => ({ id: newest ? "toast" : undefined, className: "toast", role: "status", "data-kind": toast.kind });

function Message(props: MessageProps) {
  const { toast } = props;
  // Chassé d'un côté, il part de ce côté ; sinon il s'efface sur place.
  const [fling, setFling] = useState(0);
  useEffect(() => { if (fling !== 0) dismissToast(toast.id); }, [fling, toast.id]);
  return (
    <motion.p
      {...identity(props)}
      layout
      initial={{ opacity: 0, y: 14, scale: 0.96 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={fling !== 0 ? { opacity: 0, x: fling * FLING_TRAVEL_PX, transition: { duration: 0.18 } } : { opacity: 0, scale: 0.9, transition: { duration: 0.16 } }}
      transition={{ type: "spring", stiffness: 520, damping: 34 }}
      drag="x"
      dragConstraints={{ left: 0, right: 0 }}
      dragElastic={0.8}
      onDragEnd={(_, info) => {
        if (Math.abs(info.offset.x) > FLING_OFFSET_PX || Math.abs(info.velocity.x) > FLING_SPEED) setFling(Math.sign(info.offset.x) || 1);
      }}
      onTap={() => dismissToast(toast.id)}
    >
      {toast.text}
    </motion.p>
  );
}

export function Toast() {
  const toasts = useStore(state => state.toasts);
  const calm = useCalm();
  const newest = toasts.at(-1)?.id;
  const shown = [...toasts].reverse();
  if (calm) {
    return (
      <div className="toasts">
        {shown.map(toast => <p key={toast.id} {...identity({ toast, newest: toast.id === newest })} onClick={() => dismissToast(toast.id)}>{toast.text}</p>)}
      </div>
    );
  }
  return (
    <div className="toasts">
      <AnimatePresence initial={false}>
        {shown.map(toast => <Message key={toast.id} toast={toast} newest={toast.id === newest} />)}
      </AnimatePresence>
    </div>
  );
}
