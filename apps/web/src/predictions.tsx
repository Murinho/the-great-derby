import { ELO_RULES_VERSION } from "@derby/contracts";
import { InitialRating } from "@derby/contracts/tournament";
import { Champions, Leaderboard } from "./championships.js";
import { RaceClock, RaceLifecycle, RaceResult } from "./race-lifecycle.js";
import "./predictions.css";
import { LookupInput, ParticipantDTO } from "@derby/contracts/auth";
import {
  AdminParticipantDetail,
  type AdminSnapshot,
  BetInput,
  type EditionSnapshot,
  ParticipantSnapshot,
} from "@derby/contracts/tournament";
import { matchEstimates, predictionPreview } from "@derby/domain";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import type { z } from "zod";
import { compactRating, FocusPanel } from "./admin-ui.js";
import { BettingSummary, BettingWaiting } from "./betting-summary.js";
import { ParticipantPhoto } from "./participant-photo.js";
import { useSession } from "./lib/auth.js";
import {
  amountTone,
  movementPresentation,
  predictionNet,
} from "./lib/balance-history.js";
import { bettingView, previousBettingSummary } from "./lib/betting-view.js";
import { coins } from "./lib/coins.js";
import { request } from "./lib/http.js";
import { monotonic } from "./lib/synchronization.js";
import {
  type EditionCommandController,
  useCommand,
  useEdition,
  useSelectedEdition,
} from "./lib/tournament.js";
import { useBalanceNotification } from "./lib/use-balance-notification.js";
import {
  ParticipantIcon,
  type ParticipantIconName,
} from "./participant-art.js";
import { CommandStatus, OwnProfile, Tournament } from "./tournament.js";

type Private = z.infer<typeof ParticipantSnapshot>;
type Match = NonNullable<EditionSnapshot["currentMatch"]>;
function odds(s: string) {
  return `${s.slice(0, -2) || "0"}.${s.slice(-2)}×`;
}
const statusLabel: Record<string, string> = {
  voided_pending_resolution: "Anulada · Apuestas cerradas",
  scheduled: "Por presentar",
  presented: "Presentado",
  betting_open: "Apuestas abiertas",
  betting_closed: "Apuestas cerradas",
  attempt_active: "Intento en curso",
  repeat: "Repetición",
  provisional: "Resultado provisional",
  settled: "Liquidado",
  locked: "Resultado confirmado",
};
function riders(state: EditionSnapshot, m: Match) {
  return [m.a, m.b].flatMap((slot, i) => {
    const p = m.odds
      ? i === 0
        ? m.odds.profileA
        : m.odds.profileB
      : slot.kind === "participant"
        ? state.participants.find((p) => p.id === slot.participantId)
        : null;
    return p ? [p] : [];
  });
}
function Competitors({
  state,
  match,
  selected,
  select,
  owner,
  disabled = false,
}: {
  state: EditionSnapshot;
  match: Match;
  selected?: number;
  select?: (id: number) => void;
  owner?: number;
  disabled?: boolean;
}) {
  const people = riders(state, match),
    [a, b] = people;
  const estimate =
    !match.odds &&
    state.rules.rulesVersion === ELO_RULES_VERSION &&
    a?.rating &&
    b?.rating &&
    InitialRating.safeParse(a.rating).success &&
    InitialRating.safeParse(b.rating).success
      ? matchEstimates(a.rating, b.rating)
      : null;
  const context = match.odds ?? estimate;
  return (
    <div className="competitors">
      {people.map((p, i) => {
        const multiplier =
          i === 0 ? context?.multiplierACents : context?.multiplierBCents;
        const probability =
          i === 0 ? context?.probabilityA : context?.probabilityB;
        const forbidden = people.some((p) => p.id === owner) && p.id !== owner;
        const content = (
          <>
            <ParticipantPhoto photo={p.photo} name={p.displayName} />
            <strong>{p.displayName}</strong>
            <span>Elo: {compactRating(p.rating)}</span>
            <span>
              {probability
                ? `${((BigInt(probability.replace(".", "")) * 10000n) / 10n ** 30n).toString().padStart(3, "0").replace(/(..)$/, ".$1")}% de ganar`
                : "Probabilidad pendiente"}
            </span>
            <b>{multiplier ? odds(multiplier) : "Cuota pendiente"}</b>
            {forbidden && (
              <small>Solo puedes elegirte a ti en tu carrera.</small>
            )}
          </>
        );
        return select ? (
          <button
            type="button"
            key={p.id}
            className={`rider-card ${selected === p.id ? "selected" : ""}`}
            aria-pressed={selected === p.id}
            disabled={disabled || forbidden}
            onClick={() => select(p.id)}
          >
            {content}
          </button>
        ) : (
          <article key={p.id} className="rider-card">
            {content}
          </article>
        );
      })}
    </div>
  );
}
function usePrivate(actor: number, id: number, owner?: number) {
  return useQuery({
    queryKey: ["edition", `account:${actor}`, id, "private", owner ?? "me"],
    enabled: id > 0 && owner !== 0,
    queryFn: ({ signal }) =>
      owner
        ? request(
            `/api/admin/editions/${id}/participants/${owner}`,
            AdminParticipantDetail,
            "GET",
            undefined,
            signal,
          )
        : request(
            `/api/editions/${id}/me`,
            ParticipantSnapshot,
            "GET",
            undefined,
            signal,
          ),
    structuralSharing: monotonic,
    retry: false,
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
  });
}
export function RaceControl({
  state,
  admin,
  command,
  actor,
  fresh,
}: {
  state: EditionSnapshot;
  admin: AdminSnapshot;
  command: EditionCommandController;
  actor: number;
  fresh: boolean;
}) {
  const [drawer, setDrawer] = useState(false),
    [search, setSearch] = useState(""),
    [owner, setOwner] = useState<number>(),
    [lookupMessage, setLookupMessage] = useState(""),
    [lookupPending, setLookupPending] = useState(false);
  const match = state.currentMatch ?? state.nextMatch;
  const detail = usePrivate(actor, state.editionId, owner ?? 0);
  if (!match)
    return (
      <RaceLifecycle
        state={state}
        admin={admin}
        command={command}
        fresh={fresh}
      />
    );
  const settled = state.tournament.rounds
    .flatMap((r) => r.matches)
    .some((m) => m.status === "settled");
  if (!state.currentMatch && settled)
    return (
      <>
        <RaceLifecycle
          state={state}
          admin={admin}
          command={command}
          fresh={fresh}
        />
        {admin.allowedActions.some(
          (a) => a.command === "present" && a.allowed,
        ) && (
          <button
            type="button"
            className="primary"
            disabled={command.blocked || !fresh}
            onClick={() =>
              void command.submit(
                `/api/admin/editions/${state.editionId}/matches/${match.id}/present`,
                "POST",
                { expectedStateVersion: state.stateVersion },
              )
            }
          >
            Presentar siguiente carrera
          </button>
        )}
      </>
    );
  const action = (
    {
      scheduled: ["present", "Presentar"],
      presented: ["open-betting", "Abrir apuestas"],
      betting_open: ["close-betting", "Cerrar apuestas"],
    } as const
  )[match.status as "scheduled" | "presented" | "betting_open"];
  const allowed =
    action &&
    admin.allowedActions.find((a) => a.command === action[0])?.allowed;
  return (
    <>
      <section className="panel race-control">
        <div className="race-heading">
          <h2>
            C{match.id} · Ronda {match.roundNumber}
          </h2>
          <span className="status-chip">
            {statusLabel[match.status] ?? match.status}
          </span>
        </div>
        {match.status !== "provisional" && (
          <Competitors state={state} match={match} />
        )}
        {match.status !== "provisional" && (
          <p className="odds-caption">
            {match.odds
              ? "Cuotas fijas desde la apertura."
              : "Estimaciones provisionales. Las cuotas se fijan al abrir apuestas."}
          </p>
        )}
        <div className="prediction-count">
          <strong>
            {admin.bettingCount}{" "}
            {admin.bettingCount === 1
              ? "pronóstico registrado"
              : "pronósticos registrados"}
          </strong>
          {match.status === "betting_open" && (
            <span>Participar es opcional.</span>
          )}
        </div>
      </section>
      <div className={`race-actions ${action ? "" : "empty"}`}>
        {match.status === "betting_open" && (
          <button
            type="button"
            disabled={command.blocked || !fresh}
            onClick={() => setDrawer(true)}
          >
            Registrar pronóstico
          </button>
        )}
        {action && (
          <button
            type="button"
            className="primary"
            disabled={!allowed || command.blocked || !fresh}
            onClick={() =>
              void command.submit(
                `/api/admin/editions/${state.editionId}/matches/${match.id}/${action[0]}`,
                "POST",
                action[0] === "close-betting"
                  ? { expectedState: "betting_open" }
                  : { expectedStateVersion: state.stateVersion },
              )
            }
          >
            {action[1]}
          </button>
        )}
      </div>
      <RaceLifecycle
        state={state}
        admin={admin}
        command={command}
        fresh={fresh}
      />
      <FocusPanel
        open={drawer}
        title="Registrar pronóstico"
        blocked={command.blocked}
        onClose={() => setDrawer(false)}
      >
        <p>
          C{match.id} · {statusLabel[match.status]}
        </p>
        <label>
          Buscar participante
          <input
            value={search}
            disabled={command.blocked}
            onChange={(e) => setSearch(e.target.value)}
          />
        </label>
        <button
          type="button"
          disabled={
            command.blocked ||
            lookupPending ||
            !LookupInput.safeParse({ accessCode: search }).success
          }
          onClick={async () => {
            setLookupPending(true);
            setLookupMessage("");
            try {
              const found = await request(
                "/api/admin/participants/lookup",
                ParticipantDTO,
                "POST",
                { accessCode: search },
              );
              if (state.participants.some((p) => p.id === found.id))
                setOwner(found.id);
              else
                setLookupMessage(
                  "La persona no está inscrita en esta edición.",
                );
            } catch {
              setLookupMessage(
                "No se pudo encontrar una persona con ese código.",
              );
            } finally {
              setLookupPending(false);
            }
          }}
        >
          Buscar código exacto
        </button>
        {lookupMessage && <p role="status">{lookupMessage}</p>}
        <div className="owner-results">
          {state.participants
            .filter((p) =>
              `${p.displayName} ${p.nickname ?? ""} ${p.id}`
                .toLocaleLowerCase()
                .includes(search.toLocaleLowerCase()),
            )
            .map((p) => (
              <button
                type="button"
                key={p.id}
                aria-pressed={owner === p.id}
                disabled={command.blocked}
                onClick={() => setOwner(p.id)}
              >
                {p.displayName}
                {p.nickname ? ` · ${p.nickname}` : ""}
              </button>
            ))}
        </div>
        {owner &&
          (detail.isPending ? (
            <p role="status">Consultando saldo…</p>
          ) : detail.isError ? (
            <p role="alert">No se pudo consultar el participante.</p>
          ) : (
            detail.data && (
              <PredictionForm
                key={`${owner}:${match.id}`}
                state={state}
                match={match}
                person={detail.data}
                command={command}
                delegated
                fresh={fresh && !detail.isFetching}
              />
            )
          ))}
      </FocusPanel>
    </>
  );
}
function ConfirmedPrediction({
  bet,
  state,
  submitted,
}: {
  bet: Private["betHistory"][number];
  state: EditionSnapshot;
  submitted: boolean;
}) {
  // The confirmed bet freezes the exact settlement inputs, including its power.
  const totalReturn = predictionPreview(
    BigInt(bet.amount),
    BigInt(bet.multiplierCents),
    bet.powerFactor,
  ).totalReturn;
  return (
    <article className="panel confirmed-prediction" role="status">
      <h2>{submitted ? "Pronóstico confirmado" : "Ya tienes un pronóstico"}</h2>
      <p className="confirmed-prediction-status">
        Esperando el resultado oficial
      </p>
      <p className="confirmed-prediction-player">
        <strong>
          {
            state.participants.find((p) => p.id === bet.selectedParticipantId)
              ?.displayName
          }
        </strong>
      </p>
      <div className="confirmed-prediction-stake">
        <dl>
          <dt>Apostado</dt>
          <dd>{coins(bet.amount)} DC</dd>
        </dl>
        {bet.powerFactor !== 1 && (
          <span className="power-badge">
            <span aria-hidden="true">ϟ</span> Poder ×{bet.powerFactor}
          </span>
        )}
      </div>
      <dl className="confirmed-prediction-return">
        <dt>Retorno posible</dt>
        <dd>{coins(totalReturn.toString())} DC</dd>
      </dl>
    </article>
  );
}
function PredictionForm({
  state,
  match,
  person,
  command,
  delegated = false,
  fresh,
}: {
  state: EditionSnapshot;
  match: Match;
  person: Private;
  command: EditionCommandController;
  delegated?: boolean;
  fresh: boolean;
}) {
  const [selected, setSelected] = useState<number>(),
    [amount, setAmount] = useState(""),
    [power, setPower] = useState<1 | 2 | 3>(1),
    [consent, setConsent] = useState(false),
    [review, setReview] = useState(false),
    [receiptOnEntry] = useState(command.receipt?.operationId);
  const bet = person.betHistory.find((b) => b.matchId === match.id),
    wallet = person.wallet;
  if (command.blocked)
    return (
      <article className="panel">
        <h2>Verificando pronóstico</h2>
        <CommandStatus command={command} />
        <p>
          La intención conserva su identificador. Espera el comprobante para
          conocer el resultado.
        </p>
      </article>
    );
  const receipt = command.receipt;
  const submittedBet =
    receipt?.result.bet?.ownerId === person.identity.id &&
    receipt.result.bet.matchId === match.id
      ? receipt.result.bet
      : undefined;
  // A receipt proves submission, but a newer private snapshot owns the lifecycle.
  const currentBet =
    receipt &&
    submittedBet &&
    (!bet || BigInt(person.stateVersion) < BigInt(receipt.stateVersion))
      ? submittedBet
      : bet;
  if (currentBet)
    return (
      <>
        {delegated && <RaceClock match={match} serverTime={state.serverTime} />}
        {match.result && <RaceResult match={match} state={state} />}
        {currentBet.status !== "confirmed" ? (
          <div className="balance-history">
            <PredictionCard bet={currentBet} state={state} />
          </div>
        ) : ["settled", "locked", "voided_pending_resolution"].includes(
            match.status,
          ) ? (
          <p role="status">Actualizando pronóstico…</p>
        ) : (
          <ConfirmedPrediction
            bet={currentBet}
            state={state}
            submitted={
              !!submittedBet && receipt?.operationId !== receiptOnEntry
            }
          />
        )}
      </>
    );
  if (match.status !== "betting_open" && !delegated)
    return (
      <>
        {match.result && <RaceResult match={match} state={state} />}
        <p>
          No registraste un pronóstico para esta carrera. Las apuestas están
          cerradas.
        </p>
      </>
    );
  if (!wallet)
    return (
      <p className="notice">
        No estás habilitado para pronosticar en esta edición.
      </p>
    );
  if (wallet.available === "0")
    return (
      <p className="notice">
        Sin saldo disponible. Puedes seguir consultando el torneo y tus
        movimientos.
      </p>
    );
  const open = match.status === "betting_open" && !state.edition.pausedAt;
  const parsed = BetInput.safeParse({
    selectedParticipantId: selected,
    amount,
    powerFactor: power,
  });
  const enough = parsed.success && BigInt(amount) <= BigInt(wallet.available);
  const multiplier =
    selected ===
    (match.a.kind === "participant" ? match.a.participantId : undefined)
      ? match.odds?.multiplierACents
      : match.odds?.multiplierBCents;
  const preview =
    parsed.success && multiplier
      ? predictionPreview(BigInt(amount), BigInt(multiplier), power)
      : null;
  const compatible =
    person.stateVersion === state.stateVersion &&
    person.sceneVersion === state.sceneVersion;
  const blocked = command.blocked || !open || !fresh || !compatible;
  const eligible =
    selected &&
    (!riders(state, match).some((p) => p.id === person.identity.id) ||
      selected === person.identity.id);
  const valid = !!(enough && preview && eligible && (!delegated || consent));
  return (
    <div className="prediction-form">
      <CommandStatus command={command} />
      {!open && (
        <p role="alert">
          Las apuestas están cerradas. Reconsultando el estado; no puedes
          confirmar.
        </p>
      )}
      {(!fresh || !compatible) && (
        <p role="status">
          Actualizando conexión y saldos. Espera antes de confirmar.
        </p>
      )}
      <h2>{review ? "Revisar pronóstico" : "Mi pronóstico"}</h2>
      {delegated && <RaceClock match={match} serverTime={state.serverTime} />}
      {match.result && <RaceResult match={match} state={state} />}
      <p className="status-chip">
        {statusLabel[match.status] ?? match.status} · C{match.id}
      </p>
      {review ? (
        <>
          <div className="panel review-ticket">
            <h3>Mi pronóstico</h3>
            <dl>
              <dt>Participante</dt>
              <dd>{person.identity.displayName}</dd>
              <dt>Selección</dt>
              <dd>
                {
                  riders(state, match).find((p) => p.id === selected)
                    ?.displayName
                }
              </dd>
              <dt>Cantidad</dt>
              <dd>{coins(amount)} DC</dd>
              <dt>Cuota fija</dt>
              <dd>{multiplier && odds(multiplier)}</dd>
              <dt>Poder</dt>
              <dd>{power === 1 ? "Sin poder" : `×${power}`}</dd>
            </dl>
          </div>
          {delegated && (
            <p className="notice">
              Una vez confirmado, no podrás editarlo ni cancelarlo. El poder
              queda reservado.
            </p>
          )}
        </>
      ) : (
        <>
          <Competitors
            state={state}
            match={match}
            selected={selected}
            select={setSelected}
            owner={person.identity.id}
            disabled={blocked}
          />
          <p className="balance-strip">
            Disponible <strong>{coins(wallet.available)} DC</strong>
          </p>
          <div className="stake-entry">
            <label>
              Cantidad (DC)
              <input
                inputMode="numeric"
                value={amount}
                disabled={blocked}
                onChange={(e) => setAmount(e.target.value)}
                aria-invalid={parsed.success && !enough}
                aria-describedby={
                  parsed.success && !enough
                    ? "stake-error stake-help"
                    : "stake-help"
                }
              />
            </label>
            {parsed.success && !enough && (
              <p id="stake-error" className="stake-error" role="alert">
                Saldo insuficiente.
              </p>
            )}
          </div>
          <p id="stake-help">Un entero positivo, hasta tu saldo disponible.</p>
          <fieldset disabled={blocked}>
            <legend>Poder</legend>
            <div className="power-options">
              {([1, 2, 3] as const).map((factor) => (
                <button
                  type="button"
                  key={factor}
                  aria-pressed={power === factor}
                  disabled={
                    factor !== 1 &&
                    person.powers.find((p) => p.factor === factor)?.status !==
                      "available"
                  }
                  onClick={() => setPower(factor)}
                >
                  {factor === 1 ? "Sin poder" : `×${factor}`}
                </button>
              ))}
            </div>
          </fieldset>
          <p>Los poderes multiplican la ganancia neta.</p>
          {amount && !parsed.success && (
            <p role="alert">
              Escribe una cantidad entera positiva, sin espacios ni ceros
              iniciales.
            </p>
          )}
          {delegated && (
            <label className="consent">
              <input
                type="checkbox"
                checked={consent}
                disabled={blocked}
                onChange={(e) => setConsent(e.target.checked)}
              />
              {person.identity.displayName} me autorizó a registrar este
              pronóstico.
            </label>
          )}
        </>
      )}
      {preview && (
        <div className="panel exact-preview">
          <dl>
            <dt>Retorno si gana</dt>
            <dd>{coins(preview.totalReturn.toString())} DC</dd>
            <dt>Ganancia neta</dt>
            <dd className="prediction-gain">
              +{coins(preview.netGain.toString())} DC
            </dd>
            <dt>Pérdida si pierde</dt>
            <dd className="prediction-loss">
              -{coins(preview.loss.toString())} DC
            </dd>
            {enough && (
              <>
                <dt>Saldo restante</dt>
                <dd>
                  {coins(
                    (BigInt(wallet.available) - BigInt(amount)).toString(),
                  )}{" "}
                  DC
                </dd>
              </>
            )}
          </dl>
        </div>
      )}
      {review && !delegated && (
        <p className="notice">
          Una vez confirmado, no podrás editarlo ni cancelarlo. El poder queda
          reservado.
        </p>
      )}
      <button
        type="button"
        className="primary"
        disabled={blocked || !valid}
        onClick={() => {
          if (!review) setReview(true);
          else if (parsed.success)
            void command.submit(
              `/api/${delegated ? "admin/" : ""}editions/${state.editionId}/matches/${match.id}/${delegated ? "delegated-bets" : "bets"}`,
              "POST",
              {
                ...parsed.data,
                ...(delegated
                  ? { ownerId: person.identity.id, delegatedConsent: consent }
                  : {}),
              },
            );
        }}
      >
        {review ? "Confirmar pronóstico" : "Revisar pronóstico"}
      </button>
      {review && (
        <button
          type="button"
          disabled={command.blocked}
          onClick={() => setReview(false)}
        >
          Volver a editar
        </button>
      )}
    </div>
  );
}
function Balance({
  person,
  state,
}: {
  person: Private;
  state: EditionSnapshot;
}) {
  const w = person.wallet;
  return (
    <>
      {w ? (
        <div className="wallet-card">
          <span>Disponible</span>
          <strong>{coins(w.available)} DC</strong>
          <div>
            <span>
              Reservado
              <br />
              <b>{coins(w.committed)} DC</b>
            </span>
            <span>
              Total
              <br />
              <b>{coins(w.wealth)} DC</b>
            </span>
          </div>
        </div>
      ) : (
        <p>No tienes billetera en esta edición.</p>
      )}
      <p>Tu total incluye los pronósticos pendientes.</p>
      <section
        className="balance-history"
        aria-labelledby="predictions-heading"
      >
        <h3 id="predictions-heading">Mis pronósticos</h3>
        {!person.betHistory.length && <p>Aún no hay pronósticos.</p>}
        {person.betHistory.map((bet) => (
          <PredictionCard key={bet.id} bet={bet} state={state} />
        ))}
        <h3 id="movements-heading">Movimientos</h3>
        {!person.walletTransactions.length ? (
          <p>Aún no hay movimientos.</p>
        ) : (
          <ol
            className="panel movements-panel"
            aria-labelledby="movements-heading"
          >
            {person.walletTransactions.map((movement) => (
              <MovementEntry key={movement.id} movement={movement} />
            ))}
          </ol>
        )}
      </section>
    </>
  );
}
function SignedCoins({ amount }: { amount: bigint }) {
  return (
    <>
      {amount > 0n ? "+" : amount < 0n ? "−" : ""}
      {coins((amount < 0n ? -amount : amount).toString())} DC
    </>
  );
}
function PredictionCard({
  bet,
  state,
}: {
  bet: Private["betHistory"][number];
  state: EditionSnapshot;
}) {
  const net = predictionNet(bet);
  const match = state.tournament.rounds
    .flatMap((round) => round.matches)
    .find((m) => m.id === bet.matchId);
  const label = {
    confirmed: "Pendiente",
    won: "Ganado",
    lost: "Perdido",
    voided:
      match?.status === "voided_pending_resolution"
        ? "Anulado · Reembolsado"
        : "Reembolsado",
  }[bet.status];
  return (
    <article className="panel prediction-card">
      <div className="history-entry-heading">
        <h4>Carrera C{bet.matchId}</h4>
        <span className={`outcome-badge ${bet.status}`}>{label}</span>
      </div>
      <p className="prediction-choice">
        <span>Tu elección</span>
        <strong>
          {
            state.participants.find((p) => p.id === bet.selectedParticipantId)
              ?.displayName
          }
        </strong>
      </p>
      <dl className="prediction-result">
        <dt>Resultado neto</dt>
        <dd
          className={net === null ? "neutral pending-amount" : amountTone(net)}
        >
          {net === null ? "Pendiente" : <SignedCoins amount={net} />}
        </dd>
      </dl>
      <dl className="prediction-details">
        <div>
          <dt>Apostado</dt>
          <dd>{coins(bet.amount)} DC</dd>
        </div>
        <div>
          <dt>Cuota</dt>
          <dd>{odds(bet.multiplierCents)}</dd>
        </div>
        <div>
          <dt>Retorno total</dt>
          <dd>
            {bet.payout === null ? "Pendiente" : `${coins(bet.payout)} DC`}
          </dd>
        </div>
      </dl>
      {bet.powerFactor !== 1 && (
        <div className="prediction-power">
          <span className="power-badge">
            <span aria-hidden="true">ϟ</span> Poder ×{bet.powerFactor}
          </span>
          <span>
            {bet.status === "confirmed"
              ? "Reservado"
              : bet.status === "voided"
                ? "Liberado"
                : "Consumido"}
          </span>
        </div>
      )}
    </article>
  );
}
function MovementEntry({
  movement,
}: {
  movement: Private["walletTransactions"][number];
}) {
  const entry = movementPresentation(movement);
  return (
    <li className="ledger-entry">
      <div className="history-entry-heading">
        <h4>{entry.title}</h4>
        {entry.badge && (
          <span
            className={`outcome-badge ${movement.kind === "bet_won" ? "won" : "lost"}`}
          >
            {entry.badge}
          </span>
        )}
      </div>
      <dl className="movement-details">
        <div>
          <dt>{entry.label}</dt>
          <dd className={entry.signed ? amountTone(entry.amount) : "neutral"}>
            {entry.signed ? (
              <SignedCoins amount={entry.amount} />
            ) : (
              `${coins(entry.amount.toString())} DC`
            )}
          </dd>
        </div>
        <div>
          <dt>Disponible</dt>
          <dd>{coins(movement.availableAfter)} DC</dd>
        </div>
      </dl>
      {movement.kind === "settlement_reversed" && (
        <p className="movement-note">
          Cambio reservado:{" "}
          <SignedCoins amount={BigInt(movement.committedDelta)} />
        </p>
      )}
    </li>
  );
}
export function PredictionsSpace() {
  const s = useSession().data;
  return s?.kind === "account" ? (
    <PlayerPredictions key={s.accountId} actor={s.accountId} />
  ) : (
    <Tournament />
  );
}
function PlayerPredictions({ actor }: { actor: number }) {
  const identity = `account:${actor}`,
    selection = useSelectedEdition(identity),
    id = selection.id ?? 0;
  return (
    <PlayerWorkspace key={id} actor={actor} id={id} selection={selection} />
  );
}
function PlayerWorkspace({
  actor,
  id,
  selection,
}: {
  actor: number;
  id: number;
  selection: ReturnType<typeof useSelectedEdition>;
}) {
  const identity = `account:${actor}`;
  const [tab, setTab] = useState("tournament");
  const state = useEdition(identity, id, false, tab !== "tournament"),
    person = usePrivate(actor, id),
    command = useCommand(actor, id);
  const balanceUnread = useBalanceNotification(
    actor,
    id,
    person.data,
    tab === "balance" &&
      !!state.data &&
      !!person.data &&
      state.data.state.stateVersion === person.data.stateVersion,
  );
  return (
    <div className="player-space">
      <nav className="prediction-nav" aria-label="Participante">
        {[
          ["tournament", "Torneo"],
          ["predict", "Pronosticar"],
          ["balance", "Mi saldo"],
          ["leaderboard", "Clasificación"],
          ["profile", "Perfil"],
        ].map(([key, label]) => (
          <button
            type="button"
            key={key}
            aria-label={label}
            aria-describedby={
              key === "balance" && balanceUnread
                ? "balance-notification-description"
                : undefined
            }
            aria-current={tab === key ? "page" : undefined}
            disabled={command.blocked}
            onClick={() => setTab(key ?? "tournament")}
          >
            <ParticipantIcon name={key as ParticipantIconName} />
            <span className="mobile-nav-label">
              {
                {
                  tournament: "Torneo",
                  predict: "Apuestas",
                  balance: "Saldo",
                  leaderboard: "Tabla",
                  profile: "Perfil",
                }[key ?? "tournament"]
              }
            </span>
            {key === "balance" && balanceUnread && (
              <span className="balance-notification">
                <span id="balance-notification-description" className="sr-only">
                  Cambios de saldo sin revisar
                </span>
              </span>
            )}
          </button>
        ))}
      </nav>
      {command.blocked && tab !== "predict" && tab !== "profile" && (
        <CommandStatus command={command} />
      )}
      {tab === "tournament" ? (
        <Tournament
          personalSummary={
            person.data &&
            state.data?.state.edition.pausedAt &&
            person.data.stateVersion === state.data.state.stateVersion ? (
              <RefundState
                state={state.data.state}
                person={person.data}
                onMovements={() => setTab("balance")}
              />
            ) : undefined
          }
        />
      ) : (
        <div
          className={`prediction-page${tab === "predict" ? " participant-betting" : tab === "leaderboard" ? " participant-classification" : ""}`}
        >
          <h2 className="participant-page-title">
            {
              {
                predict: "Apuestas",
                balance: "Mi Saldo",
                leaderboard: "Clasificación",
                profile: "Perfil",
              }[tab]
            }
          </h2>
          {(state.isError || person.isError) && (
            <p role="alert">
              No se pudo actualizar. Mostrando el último estado; las acciones
              están bloqueadas.
            </p>
          )}
          <label>
            Edición
            <select
              value={id}
              disabled={command.blocked}
              onChange={(e) => selection.select(Number(e.target.value))}
            >
              {selection.editions.data?.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.title}
                </option>
              ))}
            </select>
          </label>
          {!id ? (
            <p role={selection.editions.isError ? "alert" : "status"}>
              {selection.editions.isPending
                ? "Cargando ediciones…"
                : selection.editions.isError
                  ? "No se pudieron consultar las ediciones."
                  : "Aún no hay ediciones autorizadas para esta cuenta."}
            </p>
          ) : state.isPending || person.isPending ? (
            <p role="status">Cargando datos privados…</p>
          ) : (state.isError && !state.data) ||
            (person.isError && !person.data) ? (
            <p role="alert">
              No se pudieron consultar tus datos. Revisa tu conexión y vuelve a
              abrir esta vista.
            </p>
          ) : (
            state.data &&
            person.data &&
            (tab === "leaderboard" ? (
              <>
                {state.data.state.edition.status === "completed" && (
                  <Champions state={state.data.state} />
                )}
                <Leaderboard
                  participantView
                  state={state.data.state}
                  ownId={person.data.identity.id}
                />
              </>
            ) : tab === "profile" ? (
              <OwnProfile
                key={id}
                state={state.data.state}
                command={command}
                participantId={person.data.identity.id}
              />
            ) : tab === "balance" ? (
              <Balance person={person.data} state={state.data.state} />
            ) : (
              <ParticipantBetting
                key={id}
                state={state.data.state}
                person={person.data}
                command={command}
                fresh={state.fresh && !state.isFetching && !person.isFetching}
              />
            ))
          )}
        </div>
      )}
    </div>
  );
}

function ParticipantBetting({
  state,
  person,
  command,
  fresh,
}: {
  state: EditionSnapshot;
  person: Private;
  command: EditionCommandController;
  fresh: boolean;
}) {
  const view = bettingView(state, person);
  const previous = previousBettingSummary(state, person);
  const current =
    view.kind === "current"
      ? view.match
      : view.kind === "updating" &&
          state.currentMatch &&
          !["scheduled", "presented", "settled", "locked"].includes(
            state.currentMatch.status,
          )
        ? state.currentMatch
        : null;
  if (current)
    return (
      <>
        {previous?.kind === "summary" && (
          <section className="betting-space">
            <BettingSummary summary={previous} showWaiting={false} />
          </section>
        )}
        {/* Keep draft inputs mounted across a split public/private refresh,
            while withholding any mixed-version financial presentation. */}
        <div hidden={view.kind === "updating"}>
          <PredictionForm
            key={current.id}
            state={state}
            match={current}
            person={person}
            command={command}
            fresh={fresh}
          />
        </div>
        {view.kind === "updating" && (
          <p role="status">Actualizando pronóstico…</p>
        )}
      </>
    );
  return (
    <section className="betting-space">
      {command.blocked ? (
        <CommandStatus command={command} />
      ) : (
        <div role="status" aria-atomic="true">
          {view.kind === "updating" ? (
            <p>Actualizando pronóstico…</p>
          ) : view.kind === "summary" ? (
            <BettingSummary summary={view} />
          ) : (
            <BettingWaiting finished={view.kind === "finished"} />
          )}
        </div>
      )}
    </section>
  );
}

function RefundState({
  state,
  person,
  onMovements,
}: {
  state: EditionSnapshot;
  person: Private;
  onMovements: () => void;
}) {
  const bet = person.betHistory.find(
    (b) =>
      b.matchId === state.currentMatch?.id &&
      b.status === "voided" &&
      b.payout !== null,
  );
  return (
    <section className="panel">
      <h2>Edición pausada</h2>
      <p>
        Espera indicaciones del organizador. El plazo original de la carrera se
        conserva.
      </p>
      {state.currentMatch && (
        <p>
          C{state.currentMatch.id} ·{" "}
          {state.currentMatch.status === "voided_pending_resolution"
            ? "Carrera anulada"
            : "Apuestas cerradas"}
        </p>
      )}
      {bet && (
        <div className="notice">
          <h3>✓ Pronóstico reembolsado</h3>
          <p>
            {coins(bet.payout ?? "0")} DC devueltos
            {bet.powerFactor !== 1
              ? ` · Poder ×${bet.powerFactor} liberado`
              : ""}
          </p>
          <p>No puedes volver a pronosticar en C{bet.matchId}.</p>
        </div>
      )}
      {person.wallet && (
        <dl className="rules">
          <dt>Disponible</dt>
          <dd>{coins(person.wallet.available)} DC</dd>
          <dt>Reservado</dt>
          <dd>{coins(person.wallet.committed)} DC</dd>
          <dt>Total</dt>
          <dd>{coins(person.wallet.wealth)} DC</dd>
        </dl>
      )}
      <p>La carrera se resolverá con apuestas cerradas.</p>
      <button type="button" onClick={onMovements}>
        Ver mis movimientos
      </button>
    </section>
  );
}
