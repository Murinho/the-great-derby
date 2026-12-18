import type { EditionCommandController } from "./lib/tournament.js";

export function CommandStatus({
  command,
}: {
  command: EditionCommandController;
}) {
  return (
    <div className="command-status" aria-live="polite">
      {command.message && <p role="status">{command.message}</p>}
      {command.status === "unknown" && (
        <>
          <button type="button" onClick={() => void command.recover()}>
            Consultar comprobante
          </button>
          <button type="button" onClick={() => void command.retry()}>
            Reintentar misma intención
          </button>
        </>
      )}
    </div>
  );
}
