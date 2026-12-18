import {
  type AdminSnapshot,
  type EditionSnapshot,
  ProvisionalInput,
  RetryReason,
} from "@derby/contracts/tournament";
import { attemptPhase } from "@derby/domain";
import { useEffect, useState } from "react";
import { compactRating, FocusPanel } from "./admin-ui.js";
import { CharacterPreview } from "./character.js";
import type { EditionCommandController } from "./lib/tournament.js";
import "./race-lifecycle.css";

type Match = NonNullable<EditionSnapshot["currentMatch"]>;
const reasons: Record<string, string> = {
  timeout: "Tiempo agotado",
  both_failed: "Ambos fallaron",
  tie: "Empate",
  false_start: "Salida en falso",
  external_interference: "Interferencia externa",
  arbitration_uncertain: "Llegada incierta",
  other: "Otro motivo",
};
function useServerNow(serverTime: string) {
  const [anchor, setAnchor] = useState(() => ({
      server: Date.parse(serverTime),
      local: Date.now(),
    })),
    [now, setNow] = useState(() => Date.parse(serverTime));
  useEffect(() => {
    setAnchor({ server: Date.parse(serverTime), local: Date.now() });
  }, [serverTime]);
  useEffect(() => {
    const tick = () => setNow(anchor.server + Date.now() - anchor.local);
    tick();
    const timer = setInterval(tick, 200);
    document.addEventListener("visibilitychange", tick);
    window.addEventListener("focus", tick);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
      window.removeEventListener("focus", tick);
    };
  }, [anchor]);
  return now;
}
export function RaceClock({
  match,
  serverTime,
}: {
  match: Match;
  serverTime: string;
}) {
  const now = useServerNow(serverTime);
  const a = match.attempt;
  if (a?.status !== "active") return null;
  const phase = attemptPhase(
    now,
    Date.parse(a.startsAt),
    Date.parse(a.deadlineAt),
  );
  const seconds = Math.max(
    0,
    Math.ceil(
      ((phase === "countdown"
        ? Date.parse(a.startsAt)
        : Date.parse(a.deadlineAt)) -
        now) /
        1000,
    ),
  );
  return (
    <div className="race-clock">
      <span>
        {phase === "countdown"
          ? "Cuenta regresiva"
          : phase === "expired"
            ? "Tiempo agotado"
            : "Tiempo restante"}{" "}
        · Intento {a.attemptNumber}
      </span>
      <strong>
        {phase === "countdown"
          ? seconds
          : `${Math.floor(seconds / 60)
              .toString()
              .padStart(2, "0")}:${(seconds % 60).toString().padStart(2, "0")}`}
      </strong>
      <small>
        {phase === "expired"
          ? "Detengan la carrera. El organizador registra una llegada válida previa o decide repetir."
          : "El reloj no determina al ganador."}
      </small>
    </div>
  );
}
function eloDelta(before: string, after: string | null) {
  if (after === null) return "No aplica";
  const delta =
      BigInt(after.replace(".", "")) - BigInt(before.replace(".", "")),
    absolute = delta < 0n ? -delta : delta;
  const fixed = `${delta < 0n ? "-" : "+"}${absolute / 1000000000000n}.${(absolute % 1000000000000n).toString().padStart(12, "0")}`;
  return compactRating(fixed);
}
export function RaceResult({
  match,
}: {
  match: Match;
  state: EditionSnapshot;
}) {
  const r = match.result;
  if (!r) return null;
  const winner = [r.profileA, r.profileB].find((p) => p.id === r.winnerId),
    official = !!r.revisionId;
  return (
    <article
      className={`panel race-result ${official ? "official" : "provisional"}`}
    >
      <p className="status-chip">
        {official
          ? "Liquidación completada"
          : "Resultado provisional · Pendiente de confirmación"}
      </p>
      <div className="winner-ribbon">
        {winner && <CharacterPreview value={winner.character} />}
        <h3>
          {winner?.displayName} · {official ? "Avanza" : "Ganador propuesto"}
        </h3>
      </div>
      <dl className="result-facts">
        <div>
          <dt>Tipo</dt>
          <dd>{r.kind === "physical" ? "Carrera física" : "Retiro"}</dd>
        </div>
        <div>
          <dt>Intento</dt>
          <dd>{match.attempt?.attemptNumber ?? "No aplica"}</dd>
        </div>
        <div>
          <dt>Tiempo observado</dt>
          <dd>
            {r.observedFinishMs === null
              ? "No registrado"
              : `${r.observedFinishMs} ms · ${r.timingMethod}`}
          </dd>
        </div>
      </dl>
      {official && (
        <p>
          {r.processedPredictions ?? 0}{" "}
          {(r.processedPredictions ?? 0) === 1
            ? "pronóstico procesado"
            : "pronósticos procesados"}{" "}
          · Bracket actualizado
        </p>
      )}
      {!official ? (
        <p>Aún no se han liquidado los pronósticos.</p>
      ) : r.kind === "physical" ? (
        <p>
          Elo: {compactRating(r.ratingABefore)} →{" "}
          {compactRating(r.ratingAAfter)} (
          {eloDelta(r.ratingABefore, r.ratingAAfter)}) ·{" "}
          {compactRating(r.ratingBBefore)} → {compactRating(r.ratingBAfter)} (
          {eloDelta(r.ratingBBefore, r.ratingBAfter)})
        </p>
      ) : (
        <p>Pronósticos reembolsados, poderes disponibles y Elo sin cambios.</p>
      )}
    </article>
  );
}
export function RaceLifecycle({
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
  const m = state.currentMatch;
  const now = useServerNow(state.serverTime);
  const settled = state.tournament.rounds
    .flatMap((r) => r.matches)
    .filter((m) => m.result?.revisionId)
    .at(-1);
  const [panel, setPanel] = useState<"result" | "retry" | null>(null),
    [kind, setKind] = useState<"physical" | "forfeit">("physical"),
    [winner, setWinner] = useState<number | null>(null),
    [reason, setReason] = useState(""),
    [retry, setRetry] = useState("both_failed"),
    [measured, setMeasured] = useState(false),
    [ms, setMs] = useState(""),
    [method, setMethod] = useState(""),
    [error, setError] = useState("");
  const [reviewVersion, setReviewVersion] = useState(state.stateVersion);
  const blocked =
    command.blocked ||
    !fresh ||
    (!!state.edition.pausedAt &&
      !admin.allowedActions.some(
        (a) => a.command === "provisional-result" && a.allowed,
      ));
  useEffect(() => {
    if (command.status === "confirmed") {
      setPanel(null);
    }
  }, [command.status]);
  function openResult(forfeit = false) {
    if (!m) return;
    const r = m.result;
    setKind(r?.kind ?? (forfeit ? "forfeit" : "physical"));
    setWinner(r?.winnerId ?? null);
    setReason(admin.provisionalResult?.reason ?? "");
    setMeasured(r?.observedFinishMs != null);
    setMs(r?.observedFinishMs?.toString() ?? "");
    setMethod(r?.timingMethod ?? "");
    setError("");
    setReviewVersion(state.stateVersion);
    setPanel("result");
  }
  function submit(path: string, body: unknown) {
    if (!m) return;
    void command.submit(
      `/api/admin/editions/${state.editionId}/matches/${m.id}/${path}`,
      "POST",
      body,
    );
  }
  const v = { expectedStateVersion: state.stateVersion },
    a = m?.attempt;
  const countdown = a?.status === "active" && now < Date.parse(a.startsAt);
  const can = (name: string) =>
    admin.allowedActions.some((x) => x.command === name && x.allowed);
  return (
    <div className="race-lifecycle">
      {settled && !m && (
        <>
          <RaceResult match={settled} state={state} />
          <Standings state={state} />
          <p>
            {state.nextMatch
              ? "La siguiente carrera todavía no acepta pronósticos."
              : "Final disputada. A la espera del cierre de edición por el organizador."}
          </p>
        </>
      )}
      {m && (
        <>
          {["betting_closed", "repeat"].includes(m.status) && (
            <>
              <div className="attempt-limit">
                <span>02:00 · Límite por intento</span>
                <p>
                  {m.status === "repeat"
                    ? "Repetición con apuestas cerradas. Los pronósticos reembolsados no participan y no se permiten reemplazos."
                    : "Apuestas cerradas · Pronósticos reservados"}
                </p>
              </div>
              <button
                type="button"
                className="primary"
                disabled={blocked || !can("start-attempt")}
                onClick={() =>
                  submit("start-attempt", { ...v, expectedState: m.status })
                }
              >
                Iniciar cuenta regresiva
              </button>
            </>
          )}
          {m.status === "attempt_active" && (
            <>
              <RaceClock match={m} serverTime={state.serverTime} />
              <div className="race-actions">
                <button
                  type="button"
                  className="primary"
                  disabled={
                    blocked ||
                    countdown ||
                    (!!state.edition.pausedAt && m.result?.kind !== "forfeit")
                  }
                  onClick={() => openResult()}
                >
                  Registrar resultado
                </button>
                {countdown ? (
                  <button
                    type="button"
                    disabled={blocked}
                    onClick={() =>
                      submit("cancel-countdown", {
                        ...v,
                        expectedAttemptId: a?.id,
                      })
                    }
                  >
                    Cancelar cuenta regresiva
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={blocked}
                    onClick={() => {
                      setReviewVersion(state.stateVersion);
                      setPanel("retry");
                    }}
                  >
                    Repetir intento
                  </button>
                )}
              </div>
            </>
          )}
          {[
            "presented",
            "betting_closed",
            "repeat",
            "voided_pending_resolution",
          ].includes(m.status) && (
            <button
              type="button"
              disabled={blocked || !can("provisional-result")}
              onClick={() => openResult(true)}
            >
              Registrar retiro
            </button>
          )}
          {m.status === "provisional" && m.result && (
            <>
              <RaceResult match={m} state={state} />
              {admin.provisionalResult?.reason && (
                <p>Motivo del retiro: {admin.provisionalResult.reason}</p>
              )}
              <ul>
                {m.result.kind === "physical" ? (
                  <>
                    <li>Liquidar los pronósticos confirmados.</li>
                    <li>Actualizar Elo de ambos jinetes.</li>
                  </>
                ) : (
                  <>
                    <li>Devolver reservas y liberar poderes.</li>
                    <li>Conservar Elo sin cambios.</li>
                  </>
                )}
                <li>Avanzar al ganador en el bracket.</li>
              </ul>
              <div className="race-actions">
                <button
                  type="button"
                  className="primary"
                  disabled={blocked || !can("settle")}
                  onClick={() =>
                    submit("settle", {
                      ...v,
                      expectedWinnerId: m.result?.winnerId,
                      expectedAttemptId: m.result?.attemptId,
                      expectedRevision: m.result?.revisionNumber ?? 0,
                    })
                  }
                >
                  Confirmar resultado
                </button>
                <button
                  type="button"
                  disabled={
                    blocked ||
                    countdown ||
                    (!!state.edition.pausedAt && m.result?.kind !== "forfeit")
                  }
                  onClick={() => openResult()}
                >
                  Editar resultado
                </button>
              </div>
            </>
          )}
          <FocusPanel
            open={panel === "result"}
            title="Registrar resultado"
            blocked={command.blocked}
            onClose={() => setPanel(null)}
          >
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const parsed = ProvisionalInput.safeParse({
                  expectedStateVersion: reviewVersion,
                  kind,
                  winnerId: winner,
                  expectedAttemptId: a?.id ?? null,
                  ...(kind === "physical"
                    ? {
                        observedFinishMs: measured ? Number(ms) : null,
                        timingMethod: measured ? method : null,
                      }
                    : { reason }),
                });
                if (!parsed.success) {
                  setError("Elige un ganador y completa los datos requeridos.");
                  return;
                }
                submit("provisional-result", parsed.data);
              }}
            >
              <p>
                C{m.id} · {a ? `Intento ${a.attemptNumber}` : "Sin intento"}
              </p>
              <fieldset disabled={blocked}>
                <legend>Tipo de resultado</legend>
                {(["physical", "forfeit"] as const).map((k) => (
                  <label key={k}>
                    <input
                      type="radio"
                      name="kind"
                      value={k}
                      checked={kind === k}
                      disabled={
                        k === "physical" &&
                        (!["active", "completed"].includes(a?.status ?? "") ||
                          !!state.edition.pausedAt)
                      }
                      onChange={() => setKind(k)}
                    />
                    {k === "physical" ? "Carrera física" : "Retiro"}
                  </label>
                ))}
              </fieldset>
              <fieldset disabled={blocked}>
                <legend>
                  {kind === "physical"
                    ? "¿Quién terminó primero válidamente?"
                    : "¿Quién avanza por el retiro del oponente?"}
                </legend>
                <div className="winner-options">
                  {[m.a, m.b].map((slot) => {
                    if (slot.kind !== "participant") return null;
                    const p = state.participants.find(
                      (p) => p.id === slot.participantId,
                    );
                    return (
                      p && (
                        <label
                          className={winner === p.id ? "selected" : ""}
                          key={p.id}
                        >
                          <input
                            type="radio"
                            name="winner"
                            required
                            checked={winner === p.id}
                            onChange={() => setWinner(p.id)}
                          />
                          <CharacterPreview value={p.character} />
                          <strong>{p.displayName}</strong>
                        </label>
                      )
                    );
                  })}
                </div>
              </fieldset>
              {kind === "physical" ? (
                <>
                  <label>
                    <input
                      type="checkbox"
                      checked={measured}
                      onChange={(e) => setMeasured(e.target.checked)}
                    />
                    Añadir tiempo observado
                  </label>
                  <p>
                    Opcional · Solo si se midió de forma fiable. Papel roto
                    descalifica; derramar agua por sí solo no.
                  </p>
                  {measured && (
                    <>
                      <label>
                        Tiempo observado (ms)
                        <input
                          required
                          type="number"
                          min="0"
                          max="120000"
                          step="1"
                          value={ms}
                          onChange={(e) => setMs(e.target.value)}
                        />
                      </label>
                      <label>
                        Método de medición
                        <input
                          required
                          maxLength={40}
                          value={method}
                          onChange={(e) => setMethod(e.target.value)}
                        />
                      </label>
                    </>
                  )}
                </>
              ) : (
                <>
                  <label>
                    Motivo del retiro
                    <textarea
                      required
                      maxLength={1000}
                      value={reason}
                      onChange={(e) => setReason(e.target.value)}
                    />
                  </label>
                  <p>
                    Se devolverán las reservas y los poderes. Elo no cambiará.
                    Si ambos están ausentes, no elijas un ganador.
                  </p>
                </>
              )}
              <p className="notice">
                Este paso no cambia saldos, Elo ni bracket.
              </p>
              {error && <p role="alert">{error}</p>}
              {reviewVersion !== state.stateVersion && (
                <p role="alert">
                  El estado cambió. Cierra este panel y revisa de nuevo.
                </p>
              )}
              <button
                type="submit"
                className="primary"
                disabled={blocked || reviewVersion !== state.stateVersion}
              >
                Revisar resultado
              </button>
            </form>
          </FocusPanel>
          <FocusPanel
            open={panel === "retry"}
            title="Repetir intento"
            blocked={command.blocked}
            onClose={() => setPanel(null)}
          >
            <form
              onSubmit={(e) => {
                e.preventDefault();
                submit("repeat", {
                  expectedStateVersion: reviewVersion,
                  expectedAttemptId: a?.id,
                  reason: retry,
                  ...(reason ? { explanation: reason } : {}),
                });
              }}
            >
              <label>
                Motivo
                <select
                  value={retry}
                  onChange={(e) => setRetry(e.target.value)}
                >
                  {RetryReason.options.map((r) => (
                    <option key={r} value={r}>
                      {reasons[r]}
                    </option>
                  ))}
                </select>
              </label>
              {retry === "other" && (
                <label>
                  Explicación
                  <textarea
                    required
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                  />
                </label>
              )}
              <p>
                Los pronósticos, cuotas y poderes permanecen reservados. Las
                apuestas siguen cerradas.
              </p>
              <button
                type="submit"
                className="primary"
                disabled={blocked || reviewVersion !== state.stateVersion}
              >
                Confirmar repetición
              </button>
            </form>
          </FocusPanel>
          {!!m.attempts.length && (
            <details>
              <summary>Historial de intentos ({m.attempts.length})</summary>
              {m.attempts.map((a) => (
                <p key={a.id}>
                  Intento {a.attemptNumber} ·{" "}
                  {a.status === "active"
                    ? "En curso"
                    : a.status === "completed"
                      ? "Finalizado"
                      : a.status === "cancelled_before_start"
                        ? "Cancelado antes de salida"
                        : "Finalizado sin resultado físico"}
                  {a.terminationReason
                    ? ` · ${reasons[a.terminationReason] ?? a.terminationReason}`
                    : ""}
                </p>
              ))}
            </details>
          )}
        </>
      )}
    </div>
  );
}
export function Standings({ state }: { state: EditionSnapshot }) {
  return (
    <section className="panel">
      <h3>Clasificación provisional</h3>
      {state.ranking.length ? (
        <ol className="race-standings">
          {state.ranking.map((p) => (
            <li key={p.participantId}>
              <b>{p.rank}</b>
              <span>{p.displayName}</span>
              <strong>{BigInt(p.wealth).toLocaleString("es-MX")} DC</strong>
            </li>
          ))}
        </ol>
      ) : (
        <p>Sin pronosticadores elegibles.</p>
      )}
    </section>
  );
}
