import type { SessionDTO } from "@derby/contracts/auth";
import {
  CreateEditionInput,
  EditionProfilePatch,
  type EditionSnapshot,
} from "@derby/contracts/tournament";
import { type ReactNode, useState } from "react";
import {
  CharacterEditor,
  CharacterPreview,
  characterFromForm,
} from "./character.js";
import { useSession } from "./lib/auth.js";
import {
  type EditionCommandController,
  useCommand,
  useEdition,
  useSelectedEdition,
} from "./lib/tournament.js";
import { RaceClock, RaceResult } from "./race-lifecycle.js";
export function Tournament({
  personalSummary,
}: {
  personalSummary?: ReactNode;
}) {
  const session = useSession();
  if (!session.data) return null;
  const s = session.data,
    identity =
      s.kind === "account" ? `account:${s.accountId}` : `family:${s.editionId}`;
  return (
    <EditionSelector
      key={identity}
      identity={identity}
      session={s}
      personalSummary={personalSummary}
    />
  );
}
function EditionSelector({
  identity,
  session,
  personalSummary,
}: {
  identity: string;
  session: SessionDTO;
  personalSummary?: ReactNode;
}) {
  const { editions: list, id, select } = useSelectedEdition(identity);
  return (
    <div className="tournament">
      <h2>Torneo</h2>
      {list.isPending ? (
        <p>Cargando ediciones…</p>
      ) : list.isError ? (
        <p role="alert">No se pudieron consultar las ediciones.</p>
      ) : !list.data?.length ? (
        <p>Sesión activa. Aún no hay ediciones autorizadas para esta cuenta.</p>
      ) : (
        <label>
          Edición del torneo
          <select
            value={id ?? ""}
            onChange={(e) => select(Number(e.target.value))}
          >
            {list.data.map((e) => (
              <option key={e.id} value={e.id}>
                {e.year} · {e.title}
              </option>
            ))}
          </select>
        </label>
      )}
      <button type="button" onClick={() => void list.refetch()}>
        Actualizar ediciones
      </button>
      {id && (
        <EditionView
          key={`${identity}:${id}`}
          identity={identity}
          session={session}
          personalSummary={personalSummary}
          id={id}
        />
      )}
    </div>
  );
}
export function CommandStatus({
  command,
}: {
  command: ReturnType<typeof useCommand>;
}) {
  return (
    <div aria-live="polite">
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
export function NewEdition({
  command,
  disabled,
}: {
  command: EditionCommandController;
  disabled: boolean;
}) {
  const [validation, setValidation] = useState("");
  return (
    <div className="focused-form">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const data = new FormData(e.currentTarget);
          const input = CreateEditionInput.safeParse({
            year: Number(data.get("year")),
            title: String(data.get("title")),
          });
          setValidation("");
          if (input.success)
            void command.submit("/api/admin/editions", "POST", input.data);
          else
            setValidation(
              "Revisa el año y escribe un título válido para la edición.",
            );
        }}
      >
        <fieldset disabled={command.blocked || disabled}>
          <label>
            Año de la edición
            <input
              name="year"
              type="number"
              min="1"
              max="32767"
              defaultValue={new Date().getFullYear()}
              required
            />
          </label>
          <label>
            Título de la edición
            <input name="title" maxLength={120} required />
          </label>
          <button className="primary" type="submit">
            Crear edición
          </button>
        </fieldset>
        {validation && <p role="alert">{validation}</p>}
      </form>
    </div>
  );
}
function EditionView({
  identity,
  session,
  id,
  personalSummary,
}: {
  identity: string;
  session: SessionDTO;
  id: number;
  personalSummary?: ReactNode;
}) {
  const query = useEdition(identity, id, false);
  if (query.isPending) return <p>Cargando torneo…</p>;
  if (query.isError && !query.data)
    return (
      <>
        <p role="alert">No se pudo consultar el torneo.</p>
        <button type="button" onClick={() => void query.refetch()}>
          Reconsultar torneo
        </button>
      </>
    );
  if (!query.data) return null;
  const state = query.data.state;
  return (
    <>
      <p className="eyebrow">
        {query.fresh
          ? "Conectado · Actualizado"
          : "Reconectando… · Mostrando el último estado"}{" "}
        · Versión {state.stateVersion}
      </p>
      {query.isError && (
        <p role="alert">
          No se pudo actualizar el torneo. Mostrando el último estado.
        </p>
      )}
      <h3>{state.edition.title}</h3>
      <p>
        Estado:{" "}
        {
          {
            draft: "Borrador",
            prepared: "Preparado",
            in_progress: "En curso",
            completed: "Finalizado",
          }[state.edition.status]
        }
        {state.edition.pausedAt ? " · Pausado" : ""}
      </p>
      {state.currentMatch?.status === "attempt_active" && (
        <RaceClock match={state.currentMatch} serverTime={state.serverTime} />
      )}
      {state.tournament.rounds
        .flatMap((r) => r.matches)
        .filter((m) => m.result)
        .slice(-1)
        .map((m) => (
          <RaceResult key={m.id} match={m} state={state} />
        ))}
      {personalSummary}
      <Bracket state={state} />
      {session.kind === "account" && (
        <OwnProfile
          key={state.editionId}
          state={state}
          actor={session.accountId}
          participantId={session.participantId}
        />
      )}
      <h3>Participantes de la edición</h3>
      <ul className="roster-list">
        {state.participants.map((p) => (
          <li key={p.id}>
            <CharacterPreview value={p.character} />
            <strong>{p.displayName}</strong>
            {p.nickname && ` · ${p.nickname}`}
            <p>
              {p.canRace ? "Corredor" : "Sin carrera"} ·{" "}
              {p.canBet ? "Pronosticador" : "Sin pronósticos"}
            </p>
            {p.rating && <p>Elo: {p.rating}</p>}
          </li>
        ))}
      </ul>
      <h3>Clasificación</h3>
      {state.ranking.length ? (
        <ol>
          {state.ranking.map((p) => (
            <li key={p.participantId}>
              Puesto {p.rank} · {p.displayName} · {p.wealth} DC
            </li>
          ))}
        </ol>
      ) : (
        <p>Sin clasificación inicial hasta el inicio oficial.</p>
      )}
    </>
  );
}
export function Bracket({
  state,
  actions,
  byRound = false,
}: {
  state: EditionSnapshot;
  byRound?: boolean;
  actions?: (
    round: EditionSnapshot["tournament"]["rounds"][number],
    index: number,
  ) => ReactNode;
}) {
  const [selectedRound, setSelectedRound] = useState(0);

  function name(
    slot:
      | { kind: "participant"; participantId: number }
      | { kind: "winner"; matchId: number },
  ) {
    return slot.kind === "winner"
      ? `Ganador de C${slot.matchId}`
      : (state.participants.find((p) => p.id === slot.participantId)
          ?.displayName ?? "Participante");
  }
  return (
    <>
      <h3>
        Bracket {state.tournament.confirmedAt ? "confirmado" : "en borrador"}
      </h3>
      {!state.tournament.rounds.length ? (
        <p>Aún no hay sorteo.</p>
      ) : (
        <>
          {byRound && (
            <label className="mobile-round-picker">
              Ver ronda
              <select
                value={selectedRound}
                onChange={(e) => setSelectedRound(Number(e.target.value))}
              >
                {state.tournament.rounds.map((r, i) => (
                  <option value={i} key={r.roundNumber}>
                    Ronda {r.roundNumber}
                  </option>
                ))}
              </select>
            </label>
          )}
          <div className="bracket">
            {state.tournament.rounds.map((round, roundIndex) => (
              <div
                className={`bracket-round ${roundIndex === selectedRound ? "selected-round" : ""}`}
                key={round.roundNumber}
              >
                <h4>Ronda {round.roundNumber}</h4>
                {round.matches.map((m, index) => (
                  <article className="match" key={m.id}>
                    <small>
                      C{m.id} · Orden {m.order}
                    </small>
                    <p>{name(m.a)}</p>
                    <span>vs.</span>
                    <p>{name(m.b)}</p>
                    <small>
                      {
                        {
                          scheduled: "Programado",
                          presented: "Presentado",
                          betting_open: "Apuestas abiertas",
                          betting_closed: "Apuestas cerradas",
                          attempt_active: "Intento en curso",
                          repeat: "Repetición",
                          provisional: "Resultado provisional",
                          settled: "Resultado confirmado",
                          locked: "Resultado confirmado",
                          voided_pending_resolution: "Pendiente de resolución",
                        }[m.status]
                      }
                    </small>
                    {m.result?.revisionId && (
                      <p>
                        Avanza:{" "}
                        {
                          state.participants.find(
                            (p) => p.id === m.result?.winnerId,
                          )?.displayName
                        }
                      </p>
                    )}
                    {actions?.(round, index)}
                  </article>
                ))}
              </div>
            ))}
          </div>
        </>
      )}
      {state.tournament.byes.length > 0 && (
        <p>
          Pases directos de primera ronda:{" "}
          {state.tournament.byes
            .map(
              (b) =>
                state.participants.find((p) => p.id === b.participantId)
                  ?.displayName,
            )
            .join(", ")}
          . No cuentan como carreras ni victorias.
        </p>
      )}
    </>
  );
}
function OwnProfile({
  state,
  actor,
  participantId,
}: {
  state: EditionSnapshot;
  actor: number;
  participantId: number | null;
}) {
  const own = state.participants.find((p) => p.id === participantId),
    command = useCommand(actor, state.editionId);
  if (!own) return null;
  return (
    <details>
      <summary>Mi perfil de esta edición</summary>
      <form
        key={state.stateVersion}
        onSubmit={(e) => {
          e.preventDefault();
          const data = new FormData(e.currentTarget);
          const parsed = EditionProfilePatch.safeParse({
            displayName: String(data.get("ownName")),
            nickname: String(data.get("ownNickname")) || null,
            character: characterFromForm(data),
          });
          if (parsed.success)
            void command.submit(
              `/api/editions/${state.editionId}/me/profile`,
              "PATCH",
              parsed.data,
            );
        }}
      >
        <fieldset
          disabled={
            command.blocked ||
            state.edition.status === "completed" ||
            !!state.edition.pausedAt
          }
        >
          <label>
            Mi nombre
            <input
              name="ownName"
              defaultValue={own.displayName}
              maxLength={80}
              required
            />
          </label>
          <label>
            Mi apodo
            <input
              name="ownNickname"
              defaultValue={own.nickname ?? ""}
              maxLength={40}
            />
          </label>
          <CharacterEditor initial={own.character} />
          <button type="submit">Guardar mi perfil</button>
        </fieldset>
      </form>
      <CommandStatus command={command} />
    </details>
  );
}
