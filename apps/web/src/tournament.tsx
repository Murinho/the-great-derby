import { DirectoryDTO, type SessionDTO } from "@derby/contracts/auth";
import {
  type EditionSnapshot,
  type AdminSnapshot,
  AddRosterInput,
  RosterPatch,
  EditionProfilePatch,
  EditionPatch,
  CreateEditionInput,
} from "@derby/contracts/tournament";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import {
  CharacterEditor,
  CharacterPreview,
  characterFromForm,
} from "./character.js";
import { useSession } from "./lib/auth.js";
import { request } from "./lib/http.js";
import { enrollmentRating } from "./lib/enrollment-rating.js";
import {
  useCommand,
  useEdition,
  useSelectedEdition,
  type EditionCommandController,
} from "./lib/tournament.js";
export function Tournament({
  admin = false,
  command,
  disabled = false,
}: {
  admin?: boolean;
  command?: EditionCommandController;
  disabled?: boolean;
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
      admin={admin}
      command={command}
      disabled={disabled}
    />
  );
}
function EditionSelector({
  identity,
  session,
  admin,
  command,
  disabled,
}: {
  identity: string;
  session: SessionDTO;
  admin: boolean;
  command?: EditionCommandController;
  disabled: boolean;
}) {
  const { editions: list, id, select } = useSelectedEdition(identity);
  return (
    <div className="tournament">
      {!admin && <h2>Torneo</h2>}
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
            disabled={disabled}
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
          id={id}
          admin={admin}
          command={command}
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
  return (
    <details>
      <summary>Crear edición</summary>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const data = new FormData(e.currentTarget);
          const input = CreateEditionInput.safeParse({
            year: Number(data.get("year")),
            title: String(data.get("title")),
          });
          if (input.success)
            void command.submit("/api/admin/editions", "POST", input.data);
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
          <button type="submit">Crear edición</button>
        </fieldset>
      </form>
      <CommandStatus command={command} />
    </details>
  );
}
function EditionView({
  identity,
  session,
  id,
  admin,
  command,
}: {
  identity: string;
  session: SessionDTO;
  id: number;
  admin: boolean;
  command?: EditionCommandController;
}) {
  const query = useEdition(identity, id, admin);
  if (query.isPending) return <p>Cargando torneo…</p>;
  if (query.isError)
    return (
      <>
        <p role="alert">No se pudo consultar el torneo.</p>
        <button type="button" onClick={() => void query.refetch()}>
          Reconsultar torneo
        </button>
      </>
    );
  const state = query.data.state;
  return (
    <>
      <p className="eyebrow">
        {query.fresh ? "Conectado" : "Estado pendiente de actualizar"} · Versión{" "}
        {state.stateVersion}
      </p>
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
      {admin && query.data.admin && command && session.kind === "account" && (
        <Setup
          state={state}
          adminState={query.data.admin}
          command={command}
          identity={identity}
        />
      )}
      <Bracket state={state} />
      {!admin && session.kind === "account" && (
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
export function Bracket({ state }: { state: EditionSnapshot }) {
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
        <div className="bracket">
          {state.tournament.rounds.map((round) => (
            <div className="bracket-round" key={round.roundNumber}>
              <h4>Ronda {round.roundNumber}</h4>
              {round.matches.map((m) => (
                <article className="match" key={m.id}>
                  <small>
                    C{m.id} · Orden {m.order}
                  </small>
                  <p>{name(m.a)}</p>
                  <span>vs.</span>
                  <p>{name(m.b)}</p>
                  <small>Programado</small>
                </article>
              ))}
            </div>
          ))}
        </div>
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
function Setup({
  state,
  adminState,
  command,
  identity,
}: {
  state: EditionSnapshot;
  adminState: AdminSnapshot;
  command: EditionCommandController;
  identity: string;
}) {
  const [editing, setEditing] = useState<number | null>(null),
    [start, setStart] = useState(false),
    [validation, setValidation] = useState("");
  const directory = useQuery({
    queryKey: ["participants", identity],
    queryFn: ({ signal }) =>
      request(
        "/api/admin/participants",
        DirectoryDTO,
        "GET",
        undefined,
        signal,
      ),
    retry: false,
  });
  const A = `/api/admin/editions/${state.editionId}`,
    version = { expectedStateVersion: state.stateVersion };
  const preparing = ["draft", "prepared"].includes(state.edition.status),
    row = adminState.roster.find((p) => p.id === editing);
  const allowed = (name: string) =>
    !command.blocked &&
    adminState.allowedActions.some((a) => a.command === name && a.allowed);
  return (
    <div className="setup">
      <h3>Preparar edición</h3>
      <p>
        Las reglas v1.0 permanecen fijas: 120 s, cuenta regresiva de 3 s y 1000
        DC al iniciar para cada pronosticador.
      </p>
      {preparing && (
        <>
          <form
            key={`title:${state.edition.title}`}
            onSubmit={(e) => {
              e.preventDefault();
              const data = new FormData(e.currentTarget);
              void command.submit(
                A,
                "PATCH",
                EditionPatch.parse({
                  ...version,
                  title: String(data.get("editionTitle")),
                }),
              );
            }}
          >
            <fieldset disabled={command.blocked}>
              <label>
                Título del torneo
                <input
                  name="editionTitle"
                  defaultValue={state.edition.title}
                  maxLength={120}
                  required
                />
              </label>
              <button type="submit">Guardar título</button>
            </fieldset>
          </form>
          <h4>Inscripciones</h4>
          <p>
            El perfil se edita en «Participantes y cuentas». Aquí solo se
            configura la participación y el rating.
          </p>
          {directory.isError && (
            <p role="alert">No se pudo consultar el directorio.</p>
          )}
          <form
            key={`roster:${editing ?? "new"}:${state.stateVersion}`}
            onSubmit={(e) => {
              e.preventDefault();
              setValidation("");
              const data = new FormData(e.currentTarget),
                canRace = data.get("canRace") === "on";
              const rating = enrollmentRating(
                canRace,
                String(data.get("initialRating")),
                row,
              );
              if (!rating) {
                setValidation(
                  "Revisa el Elo inicial: de 100 a 4000, con hasta 12 decimales.",
                );
                return;
              }
              const input = {
                ...version,
                canRace,
                canBet: data.get("canBet") === "on",
                ...rating,
              };
              if (row) {
                const parsed = RosterPatch.safeParse({
                  ...input,
                });
                if (parsed.success)
                  void command.submit(
                    `${A}/participants/${row.id}`,
                    "PATCH",
                    parsed.data,
                  );
                else
                  setValidation(
                    "Revisa el perfil, modalidad y Elo inicial (100 a 4000, hasta 12 decimales).",
                  );
              } else {
                const parsed = AddRosterInput.safeParse({
                  ...input,
                  participantId: Number(data.get("participantId")),
                });
                if (parsed.success)
                  void command.submit(`${A}/participants`, "POST", parsed.data);
                else
                  setValidation(
                    "Revisa la identidad, modalidad y Elo inicial (100 a 4000, hasta 12 decimales).",
                  );
              }
            }}
          >
            <fieldset disabled={command.blocked}>
              {row && (
                <p>
                  Inscripción de {row.displayName} · #{row.id}
                </p>
              )}
              {!row && (
                <label>
                  Identidad del directorio
                  <select name="participantId" required defaultValue="">
                    <option value="" disabled>
                      Seleccionar identidad
                    </option>
                    {directory.data
                      ?.filter(
                        (p) => !adminState.roster.some((r) => r.id === p.id),
                      )
                      .map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.defaultDisplayName} · #{p.id}
                        </option>
                      ))}
                  </select>
                </label>
              )}
              <label>
                <input
                  type="checkbox"
                  name="canRace"
                  defaultChecked={row?.canRace ?? true}
                />{" "}
                Puede correr
              </label>
              <label>
                <input
                  type="checkbox"
                  name="canBet"
                  defaultChecked={row?.canBet ?? true}
                />{" "}
                Puede pronosticar
              </label>
              <p>Desmarcar ambas opciones inscribe como espectador.</p>
              <label>
                Elo inicial (sólo corredores)
                <input
                  name="initialRating"
                  inputMode="decimal"
                  defaultValue={row?.initialRating ?? "1500"}
                  pattern="[0-9]+(\.[0-9]{1,12})?"
                />
              </label>
              <button type="submit">
                {row ? "Guardar inscripción" : "Añadir al roster"}
              </button>
              {row && (
                <button type="button" onClick={() => setEditing(null)}>
                  Nueva inscripción
                </button>
              )}
            </fieldset>
          </form>
          <ul>
            {adminState.roster.map((p) => (
              <li key={p.id}>
                {p.displayName} · #{p.id}
                <button
                  type="button"
                  disabled={command.blocked}
                  onClick={() => setEditing(p.id)}
                >
                  Editar inscripción #{p.id}
                </button>
                <button
                  type="button"
                  disabled={command.blocked || state.edition.status !== "draft"}
                  onClick={() => {
                    if (
                      window.confirm(`¿Retirar a ${p.displayName} del roster?`)
                    )
                      void command.submit(
                        `${A}/participants/${p.id}`,
                        "DELETE",
                        undefined,
                        state.stateVersion,
                      );
                  }}
                >
                  Retirar inscripción #{p.id}
                </button>
              </li>
            ))}
          </ul>
          <p>
            Cambiar modalidades o ratings invalida el sorteo y la confirmación.
          </p>
          <button
            type="button"
            disabled={!allowed("generate")}
            onClick={() => {
              if (
                !state.tournament.rounds.length ||
                window.confirm("¿Reemplazar el sorteo actual?")
              )
                void command.submit(`${A}/bracket/generate`, "POST", version);
            }}
          >
            Generar bracket
          </button>
          <button
            type="button"
            disabled={!allowed("confirm")}
            onClick={() =>
              void command.submit(`${A}/bracket/confirm`, "POST", version)
            }
          >
            Confirmar bracket
          </button>
        </>
      )}
      {state.tournament.rounds.map((round) => (
        <div key={round.roundNumber}>
          <h4>Orden de ronda {round.roundNumber}</h4>
          <ol>
            {round.matches.map((m, index) => (
              <li key={m.id}>
                C{m.id}
                <button
                  type="button"
                  disabled={index === 0 || !allowed("order")}
                  aria-label={`Subir C${m.id}`}
                  onClick={() => {
                    const ids = round.matches.map((m) => m.id);
                    [ids[index - 1], ids[index]] = [
                      ids[index] as number,
                      ids[index - 1] as number,
                    ];
                    void command.submit(`${A}/bracket/order`, "PATCH", {
                      ...version,
                      roundNumber: round.roundNumber,
                      orderedMatchIds: ids,
                    });
                  }}
                >
                  ↑
                </button>
              </li>
            ))}
          </ol>
        </div>
      ))}
      {preparing && (
        <>
          <button
            type="button"
            disabled={!allowed("start")}
            onClick={() => setStart(true)}
          >
            Iniciar edición
          </button>
          {start && (
            <aside aria-label="Confirmación de inicio">
              <p>
                Se congelarán roster, modalidades y Elo inicial. Cada
                pronosticador recibirá exactamente 1000 DC. No se abrirán
                pronósticos.
              </p>
              <button
                type="button"
                disabled={!allowed("start")}
                onClick={() => {
                  setStart(false);
                  void command.submit(`${A}/start`, "POST", version);
                }}
              >
                Confirmar inicio oficial
              </button>
              <button type="button" onClick={() => setStart(false)}>
                Volver a revisar
              </button>
            </aside>
          )}
        </>
      )}
      {validation && <p role="alert">{validation}</p>}
    </div>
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
