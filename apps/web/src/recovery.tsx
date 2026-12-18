import { CommandStatus } from "./command-status.js";
import {
  type AdminSnapshot,
  type EditionSnapshot,
  LogicalExport,
  Reconciliation,
} from "@derby/contracts/tournament";
import { useEffect, useState } from "react";
import type { z } from "zod";
import { FocusPanel } from "./admin-ui.js";
import { Champions } from "./championships.js";
import { request } from "./lib/http.js";
import type { EditionCommandController } from "./lib/tournament.js";
import { RaceLifecycle } from "./race-lifecycle.js";
import "./recovery.css";
export function Recovery({
  state,
  admin,
  command,
  fresh,
}: {
  state: EditionSnapshot;
  admin: AdminSnapshot;
  command: EditionCommandController;
  fresh: boolean;
}) {
  const [panel, setPanel] = useState<
      "pause" | "void" | "rollback" | "close" | null
    >(null),
    [reason, setReason] = useState(""),
    [ack, setAck] = useState(false),
    [review, setReview] = useState(state.stateVersion),
    [diagnostic, setDiagnostic] = useState<z.infer<
      typeof Reconciliation
    > | null>(null),
    [reading, setReading] = useState(false),
    [feedback, setFeedback] = useState("");
  const m = state.currentMatch ?? state.nextMatch,
    target = state.tournament.rounds
      .flatMap((r) => r.matches)
      .find(
        (m) =>
          m.result?.revisionId === admin.rollbackEligibility.targetRevisionId,
      );
  const available = (name: string) =>
    admin.allowedActions.find((a) => a.command === name);
  const can = (name: string) =>
    !!available(name)?.allowed && fresh && !command.blocked;
  useEffect(() => {
    if (command.status === "confirmed") {
      setPanel(null);
      setReason("");
      setAck(false);
    }
  }, [command.status]);
  const stale = review !== state.stateVersion;
  function open(action: NonNullable<typeof panel>) {
    setPanel(action);
    setReview(state.stateVersion);
    setAck(false);
  }
  async function read(exporting = false) {
    setReading(true);
    setFeedback("");
    try {
      if (exporting) {
        const data = await request(
          `/api/admin/editions/${state.editionId}/export`,
          LogicalExport,
        );
        const url = URL.createObjectURL(
          new Blob([JSON.stringify(data, null, 2)], {
            type: "application/json",
          }),
        );
        const link = document.createElement("a");
        link.href = url;
        link.download = `derby-${state.edition.year}.json`;
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        setFeedback(
          "Exportación lógica descargada. Guárdala en privado. No sustituye un respaldo completo de PostgreSQL.",
        );
      } else {
        const result = await request(
          `/api/admin/editions/${state.editionId}/reconciliation`,
          Reconciliation,
        );
        setDiagnostic(result);
        setFeedback(
          result.ok
            ? "Integridad verificada."
            : "Conciliación fallida. Revisa los detalles; no se hicieron reparaciones.",
        );
      }
    } catch {
      setFeedback(
        exporting
          ? "No se pudo descargar la exportación."
          : "No se pudo consultar la conciliación.",
      );
    } finally {
      setReading(false);
    }
  }
  return (
    <div className="recovery-space">
      <section className="panel">
        <p className="eyebrow">
          {state.edition.title} · {state.edition.year}
        </p>
        <h2>
          {state.edition.status === "completed"
            ? "Edición cerrada"
            : state.edition.pausedAt
              ? "Edición pausada"
              : "Pausa y recuperación"}
        </h2>
        <p className="recovery-context">
          {m
            ? `C${m.id} · ${[m.a, m.b].map((s) => (s.kind === "participant" ? state.participants.find((p) => p.id === s.participantId)?.displayName : "Por definir")).join(" vs ")} · ${m.status === "voided_pending_resolution" ? "Anulada · Apuestas cerradas" : m.status}`
            : "Sin carrera pendiente"}
        </p>
        <p>
          La pausa conserva la fase y el plazo original de 120 segundos. El
          reloj físico no se congela ni se extiende.
        </p>
        {m?.attempt && (
          <p>
            Intento {m.attempt.attemptNumber} · Plazo original:{" "}
            {new Date(m.attempt.deadlineAt).toLocaleTimeString("es-MX")}
          </p>
        )}
        {state.edition.status === "in_progress" && (
          <div className="recovery-actions">
            {!state.edition.pausedAt ? (
              <button
                type="button"
                disabled={!can("pause")}
                onClick={() => open("pause")}
              >
                Pausar edición
              </button>
            ) : (
              <>
                <p className="notice">
                  Espera la resolución del organizador. No se permiten acciones
                  competitivas ordinarias.
                </p>
                {m?.status === "voided_pending_resolution" && (
                  <div className="recovery-option">
                    <div>
                      <h3>Reprogramar carrera anulada</h3>
                      <p>
                        Mismo enfrentamiento. Sin nuevos pronósticos. Reanuda
                        antes de iniciar otro intento.
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={!can("reschedule")}
                      onClick={() =>
                        void command.submit(
                          `/api/admin/editions/${state.editionId}/matches/${m.id}/reschedule`,
                          "POST",
                          { expectedStateVersion: state.stateVersion },
                        )
                      }
                    >
                      Reprogramar
                    </button>
                  </div>
                )}
                <button
                  className="primary"
                  type="button"
                  disabled={!can("resume")}
                  onClick={() =>
                    void command.submit(
                      `/api/admin/editions/${state.editionId}/resume`,
                      "POST",
                      { expectedStateVersion: state.stateVersion },
                    )
                  }
                >
                  Reanudar edición
                </button>
                {!available("resume")?.allowed && (
                  <p>{available("resume")?.reason}</p>
                )}
              </>
            )}
            {can("void") && (
              <details>
                <summary>Anulación oficial sin ganador</summary>
                <p>
                  Devuelve reservas, libera poderes y pausa automáticamente. No
                  permite volver a pronosticar en este duelo.
                </p>
                <button
                  className="danger"
                  type="button"
                  onClick={() => open("void")}
                >
                  Anular carrera
                </button>
              </details>
            )}
          </div>
        )}
      </section>
      {state.edition.pausedAt &&
        m &&
        ["voided_pending_resolution", "repeat", "provisional"].includes(
          m.status,
        ) && (
          <section className="panel">
            <h2>Resolución por retiro válido</h2>
            <p>
              Solo si un oponente se retira. Si ambos están ausentes, conserva
              la pausa.
            </p>
            <RaceLifecycle
              state={state}
              admin={admin}
              command={command}
              fresh={fresh}
            />
          </section>
        )}
      <section className="panel">
        <h2>Último resultado</h2>
        <p>
          {target
            ? `C${target.id} · Revisión ${target.result?.revisionNumber}`
            : "Sin resultado efectivo"}
        </p>
        <p className="status-chip">
          {admin.rollbackEligibility.allowed
            ? "✓ Reversión disponible"
            : "🔒 Reversión bloqueada"}
        </p>
        <p>{admin.rollbackEligibility.reason}</p>
        {target && (
          <button
            type="button"
            disabled={!can("rollback")}
            onClick={() => open("rollback")}
          >
            Revertir último resultado
          </button>
        )}
      </section>
      <section className="panel">
        <h2>Integridad y cierre</h2>
        <p>
          La conciliación es de solo lectura. El cierre vuelve a comprobar todos
          los requisitos dentro de la transacción.
        </p>
        <div className="recovery-buttons">
          <button
            type="button"
            disabled={reading || command.blocked}
            onClick={() => void read()}
          >
            Ver conciliación
          </button>
          <button
            type="button"
            disabled={reading || command.blocked}
            onClick={() => void read(true)}
          >
            Exportar datos
          </button>
        </div>
        {reading && <p role="status">Consultando…</p>}
        {feedback && <p role="status">{feedback}</p>}
        {diagnostic && (
          <div className="notice">
            <strong>
              {diagnostic.ok
                ? "✓ Integridad verificada"
                : "⚠ Conciliación fallida"}{" "}
              · Versión {diagnostic.stateVersion}
              {diagnostic.stateVersion !== state.stateVersion
                ? " · Consulta anterior"
                : ""}
            </strong>
            <details>
              <summary>Ver detalles ({diagnostic.issues.length})</summary>
              {diagnostic.issues.map((i) => (
                <p key={`${i.category}:${i.references.join(",")}:${i.message}`}>
                  {i.category} · {i.references.join(", ")} · {i.message}
                </p>
              ))}
              {!diagnostic.issues.length && (
                <p>
                  Monederos, ledger, reservas, poderes, revisiones, bracket y
                  Elo consistentes.
                </p>
              )}
            </details>
          </div>
        )}
        <ul className="closure-checklist">
          <li>
            {state.championships.raceChampionId ? "✓" : "○"} Final resuelta y
            campeón válido
          </li>
          <li>
            {state.tournament.rounds
              .flatMap((r) => r.matches)
              .every((m) => ["settled", "locked"].includes(m.status))
              ? "✓"
              : "○"}{" "}
            Sin carreras ni anulaciones pendientes
          </li>
          <li>
            {can("close") || state.edition.status === "completed" ? "✓" : "○"}{" "}
            Reservas en cero e integridad verificadas por el servidor
          </li>
        </ul>
        <Champions state={state} />
        {state.edition.status !== "completed" ? (
          <>
            <p className="notice">
              El cierre es definitivo y bloquea la última reversión.
            </p>
            <button
              type="button"
              className="danger"
              disabled={!can("close")}
              onClick={() => open("close")}
            >
              Cerrar edición
            </button>
            {!available("close")?.allowed && (
              <p>
                El cierre requiere final resuelta, cero reservas y conciliación
                correcta.
              </p>
            )}
          </>
        ) : (
          <p>
            Historia definitiva.{" "}
            <a href={`/admin?edition=${state.editionId}&view=leaderboard`}>
              Ver clasificación final
            </a>{" "}
            ·{" "}
            <a href={`/admin?edition=${state.editionId}&view=draw`}>
              Ver bracket
            </a>{" "}
          </p>
        )}
      </section>
      <FocusPanel
        open={!!panel}
        title={
          panel === "void"
            ? `Anular C${m?.id} sin ganador`
            : panel === "rollback"
              ? `Revertir resultado de C${target?.id}`
              : panel === "close"
                ? "Cerrar edición permanentemente"
                : "Pausar edición"
        }
        blocked={command.blocked}
        onClose={() => setPanel(null)}
      >
        <CommandStatus command={command} />
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (!panel || stale || !can(panel)) return;
            const match = panel === "rollback" ? target : m;
            const path =
              panel === "void" || panel === "rollback"
                ? `matches/${match?.id}/${panel}`
                : panel;
            void command.submit(
              `/api/admin/editions/${state.editionId}/${path}`,
              "POST",
              {
                expectedStateVersion: review,
                ...(panel === "pause" ||
                panel === "void" ||
                panel === "rollback"
                  ? { reason }
                  : {}),
                ...(panel === "void"
                  ? { expectedAttemptId: m?.attempt?.id ?? null, confirm: true }
                  : {}),
                ...(panel === "rollback"
                  ? {
                      targetRevisionId:
                        admin.rollbackEligibility.targetRevisionId,
                      confirm: true,
                    }
                  : {}),
              },
            );
          }}
        >
          <p>
            {panel === "void"
              ? `C${m?.id} · ${m?.attempt ? `Intento ${m.attempt.attemptNumber}` : "Sin intento"}`
              : panel === "rollback"
                ? `Revisión ${target?.result?.revisionNumber} · ${target?.result?.revisionId}`
                : state.edition.title}
          </p>
          <p>
            {panel === "pause"
              ? "Se conserva la fase, los timestamps y el plazo original. Pausar no detiene el tiempo físico."
              : panel === "void"
                ? "Se devolverán solo las reservas vigentes y se liberarán sus poderes. Sin ganador, Elo ni avance. La edición quedará pausada y este duelo no aceptará pronósticos de reemplazo."
                : panel === "rollback"
                  ? "Se restaurarán saldos, reservas, Elo exacto, poderes y bracket. Se invalidará la preparación posterior y la celebración. Volverá a revisión provisional con apuestas cerradas. Las devoluciones de anulaciones anteriores se conservan."
                  : "Se congelarán perfiles, clasificación, Elo y ambos campeonatos. Se bloqueará la última reversión de forma permanente."}
          </p>
          {panel !== "close" && (
            <label>
              Motivo
              <textarea
                value={reason}
                required
                maxLength={1000}
                disabled={command.blocked}
                onChange={(e) => setReason(e.target.value)}
              />
            </label>
          )}
          {panel !== "pause" && (
            <label className="consent">
              <input
                type="checkbox"
                required
                checked={ack}
                disabled={command.blocked}
                onChange={(e) => setAck(e.target.checked)}
              />
              {panel === "void"
                ? "Entiendo que no habrá nuevos pronósticos en este duelo"
                : panel === "close"
                  ? "Confirmo el cierre definitivo"
                  : "He revisado las consecuencias de la reversión"}
            </label>
          )}
          {stale && (
            <p role="alert">
              El estado cambió. Vuelve a abrir la confirmación para revisar los
              datos vigentes.
            </p>
          )}
          <div className="recovery-buttons">
            <button
              type="button"
              disabled={command.blocked}
              onClick={() => setPanel(null)}
            >
              Volver
            </button>
            <button
              type="submit"
              className={panel === "pause" ? "primary" : "danger"}
              disabled={
                command.blocked ||
                stale ||
                !fresh ||
                (panel !== "pause" && !ack)
              }
            >
              {panel === "void"
                ? "Confirmar anulación"
                : panel === "rollback"
                  ? "Confirmar reversión"
                  : panel === "close"
                    ? "Confirmar cierre definitivo"
                    : "Confirmar pausa"}
            </button>
          </div>
        </form>
      </FocusPanel>
    </div>
  );
}
