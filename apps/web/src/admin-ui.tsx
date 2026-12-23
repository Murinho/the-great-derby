import { type ReactNode, useEffect, useId, useRef } from "react";

export { compactRating } from "./lib/roster-rating.js";

/** Native modal semantics provide focus containment, Escape and focus restoration. */
export function FocusPanel({
  open,
  title,
  blocked = false,
  onClose,
  children,
}: {
  open: boolean;
  title: string;
  blocked?: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null),
    id = useId();
  useEffect(() => {
    if (!open) return;
    const dialog = ref.current;
    const previous = document.activeElement;
    dialog?.showModal();
    return () => {
      dialog?.close();
      if (previous instanceof HTMLElement && previous.isConnected)
        previous.focus();
      else document.querySelector<HTMLElement>("[data-page-title]")?.focus();
    };
  }, [open]);
  return (
    <dialog
      ref={ref}
      aria-labelledby={id}
      className="focus-panel"
      onKeyDown={(e) => {
        // Wrap keyboard focus explicitly at the panel boundary; nested photo
        // dialogs retain their own native focus scope.
        if (
          e.key !== "Tab" ||
          (e.target as HTMLElement).closest("dialog") !== e.currentTarget
        )
          return;
        const controls = Array.from(
          e.currentTarget.querySelectorAll<HTMLElement>(
            "button,input,select,textarea,a[href],[tabindex]",
          ),
        ).filter(
          (el) =>
            !el.matches(":disabled,[hidden],[tabindex='-1']") &&
            el.getClientRects().length > 0,
        );
        const first = controls[0],
          last = controls.at(-1);
        if (e.shiftKey && e.target === first && last) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && e.target === last && first) {
          e.preventDefault();
          first.focus();
        }
      }}
      onCancel={(e) => {
        e.preventDefault();
        if (!blocked) onClose();
      }}
    >
      {open && (
        <>
          <div className="focus-heading">
            <h2 id={id}>{title}</h2>
            <button
              type="button"
              disabled={blocked}
              onClick={onClose}
              aria-label="Cerrar panel"
            >
              Cerrar ×
            </button>
          </div>
          {blocked && (
            <p className="notice">
              Termina la operación o consulta su comprobante antes de salir.
            </p>
          )}
          {children}
        </>
      )}
    </dialog>
  );
}
export const editionStatus = {
  draft: "Borrador",
  prepared: "Preparado",
  in_progress: "En curso",
  completed: "Finalizado",
};
