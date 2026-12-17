import { type ReactNode, useEffect, useId, useRef } from "react";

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
/** Strip display-only zeroes without converting the authoritative decimal to Number. */
export function compactRating(value: string | null) {
  return value?.replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "") ?? "—";
}
