import { DirectoryDTO } from "@derby/contracts/auth";
import {
  AddRosterInput,
  type AdminSnapshot,
  EditionPatch,
  type EditionSnapshot,
  RosterPatch,
} from "@derby/contracts/tournament";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router";
import type { AdminView } from "./admin-shell.js";
import { compactRating, editionStatus, FocusPanel } from "./admin-ui.js";
import { ParticipantPhoto } from "./participant-photo.js";
import { enrollmentRating } from "./lib/enrollment-rating.js";
import { request } from "./lib/http.js";
import {
  type EditionCommandController,
  useEditions,
} from "./lib/tournament.js";
import { Bracket, CommandStatus } from "./tournament.js";

type Props = {
  view: AdminView;
  state: EditionSnapshot;
  adminState: AdminSnapshot;
  command: EditionCommandController;
  disabled: boolean;
  identity: string;
  navigate: (view: AdminView) => void;
};
export function AdminEditionPage(props: Props) {
  const { view, state, adminState, command, disabled, navigate } = props;
  const [validation, setValidation] = useState("");
  const blocked = disabled || command.blocked;
  const allowed = (name: string) =>
    !blocked &&
    adminState.allowedActions.some((a) => a.command === name && a.allowed);
  const preparing = ["draft", "prepared"].includes(state.edition.status);
  const racers = state.participants.filter((p) => p.canRace).length;
  if (view === "summary")
    return (
      <>
        <p>
          Prepara la edición paso a paso. Cada cambio se confirma con el
          servidor.
        </p>
        <div className="stat-grid">
          <div className="panel">
            <small>Estado</small>
            <strong className="stat-value">
              {editionStatus[state.edition.status]}
            </strong>
          </div>
          <div className="panel">
            <small>Inscritos</small>
            <strong className="stat-value">{state.participants.length}</strong>
          </div>
          <div className="panel">
            <small>Corredores</small>
            <strong className="stat-value">{racers}</strong>
          </div>
          <div className="panel">
            <small>Pronosticadores</small>
            <strong className="stat-value">
              {state.participants.filter((p) => p.canBet).length}
            </strong>
          </div>
        </div>
        <div className="panel next-step">
          <p className="eyebrow">
            {preparing ? "Siguiente paso" : "Inicio confirmado"}
          </p>
          <h2>
            {!preparing
              ? "La edición ha iniciado"
              : racers < 2
                ? "Completa las inscripciones"
                : !state.tournament.rounds.length
                  ? "Todo listo para el sorteo"
                  : state.tournament.confirmedAt
                    ? "Revisa e inicia la edición"
                    : "Revisa y confirma el bracket"}
          </h2>
          <p>
            {!preparing
              ? "Las inscripciones, modalidades y Elo inicial están congelados."
              : racers < 2
                ? "Necesitas al menos dos corredores. Puedes inscribir también pronosticadores y espectadores."
                : "Comprueba el cuadro, los pases directos y el orden antes del inicio oficial."}
          </p>
          <button
            type="button"
            className="primary"
            disabled={blocked}
            onClick={() =>
              navigate(racers < 2 && preparing ? "roster" : "draw")
            }
          >
            {racers < 2 && preparing
              ? "Ir a Inscripciones"
              : "Ir a Sorteo e inicio"}
          </button>
        </div>
        {!preparing && (
          <div className="panel">
            <h2>Clasificación inicial</h2>
            <ol>
              {state.ranking.map((p) => (
                <li key={p.participantId}>
                  Puesto {p.rank} · {p.displayName} · {p.wealth} DC
                </li>
              ))}
            </ol>
          </div>
        )}
      </>
    );
  if (view === "data")
    return (
      <>
        <p>
          Datos de la edición seleccionada. El año y las reglas v1.0 son fijos.
        </p>
        <div className="data-grid">
          <form
            className="panel"
            key={state.edition.title}
            onSubmit={(e) => {
              e.preventDefault();
              if (!allowed("configure")) return;
              const input = EditionPatch.safeParse({
                expectedStateVersion: state.stateVersion,
                title: String(
                  new FormData(e.currentTarget).get("editionTitle"),
                ),
              });
              setValidation("");
              if (!input.success) {
                setValidation("Escribe un título válido para la edición.");
                return;
              }
              if (input.success)
                void command.submit(
                  `/api/admin/editions/${state.editionId}`,
                  "PATCH",
                  input.data,
                );
            }}
          >
            <fieldset disabled={!allowed("configure")}>
              <legend>Información general</legend>
              <label>
                Año
                <input readOnly value={state.edition.year} />
              </label>
              <label>
                Título del torneo
                <input
                  name="editionTitle"
                  defaultValue={state.edition.title}
                  maxLength={120}
                  required
                />
              </label>
              {preparing && (
                <button type="submit" className="primary">
                  Guardar título
                </button>
              )}
            </fieldset>
            {validation && <p role="alert">{validation}</p>}
            {!preparing && (
              <p className="notice">
                La edición ha iniciado. Estos datos ya no se pueden editar.
              </p>
            )}
          </form>
          <div className="panel">
            <h2>Reglas del torneo</h2>
            <dl className="rules">
              <dt>Versión de reglas</dt>
              <dd>{state.rules.rulesVersion}</dd>
              <dt>Parámetros Elo fijos</dt>
              <dd>
                K = {state.rules.eloK} · Escala {state.rules.eloScale}
              </dd>
              <dt>Duración de carrera</dt>
              <dd>{state.rules.raceDurationSeconds} segundos</dd>
              <dt>Cuenta regresiva</dt>
              <dd>{state.rules.countdownSeconds} segundos</dd>
              <dt>Crédito inicial por pronosticador</dt>
              <dd>1,000 DC · una sola vez al iniciar</dd>
              <dt>Elo inicial de corredores nuevos</dt>
              <dd>
                1500 · asignación permitida de 1200 a 1800 antes del inicio;
                sugerido 1300–1700
              </dd>
            </dl>
          </div>
        </div>
      </>
    );
  if (view === "roster") return <Enrollments {...props} />;
  if (view === "draw") return <Draw {...props} />;
  return null;
}
function Enrollments({
  state,
  adminState,
  command,
  disabled,
  identity,
}: Props) {
  const [params, setParams] = useSearchParams(),
    [validation, setValidation] = useState("");
  const editing = params.get("enrollment"),
    open = editing !== null;
  const row = adminState.roster.find((p) => String(p.id) === editing);
  const [canRace, setCanRace] = useState(row?.canRace ?? true);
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
  const blocked = command.blocked || disabled;
  const allowed = adminState.allowedActions.some(
    (a) => a.command === "roster" && a.allowed,
  );
  const A = `/api/admin/editions/${state.editionId}`;
  function close() {
    setParams((p) => {
      p.delete("enrollment");
      return p;
    });
    setValidation("");
  }
  function edit(id: number | null) {
    setValidation("");
    setCanRace(adminState.roster.find((p) => p.id === id)?.canRace ?? true);
    setParams((p) => {
      p.set("enrollment", id === null ? "new" : String(id));
      return p;
    });
  }
  async function save(data: FormData) {
    if (blocked || !allowed) return;
    const rating = enrollmentRating(
      data.get("canRace") === "on",
      String(data.get("initialRating") ?? ""),
      row,
    );
    if (!rating) {
      setValidation(
        "Revisa el Elo inicial: de 1200 a 1800, con hasta 12 decimales.",
      );
      return;
    }
    const input = {
      expectedStateVersion: state.stateVersion,
      canRace: data.get("canRace") === "on",
      canBet: data.get("canBet") === "on",
      ...rating,
    };
    const parsed = row
      ? RosterPatch.safeParse(input)
      : AddRosterInput.safeParse({
          ...input,
          participantId: Number(data.get("participantId")),
        });
    if (!parsed.success) {
      setValidation("Revisa la identidad, modalidad y Elo inicial.");
      return;
    }
    submitted.current = true;
    await command.submit(
      `${A}/participants${row ? `/${row.id}` : ""}`,
      row ? "PATCH" : "POST",
      parsed.data,
    );
  }
  const submitted = useRef(false);
  useEffect(() => {
    if (submitted.current && command.status === "confirmed") {
      submitted.current = false;
      setParams((p) => {
        p.delete("enrollment");
        return p;
      });
    }
  }, [command.status, setParams]);
  return (
    <>
      <div className="page-actions">
        <p>
          La participación pertenece a esta edición. Edita nombres, fotos y
          acceso en Participantes y cuentas.
        </p>
        {allowed && (
          <button
            type="button"
            className="primary"
            disabled={blocked}
            onClick={() => edit(null)}
          >
            Añadir al roster
          </button>
        )}
      </div>
      {!allowed && (
        <p className="notice">
          Inscripciones congeladas: no se pueden cambiar modalidades ni Elo
          después del inicio o mientras la edición esté pausada.
        </p>
      )}
      <div className="panel">
        <table className="roster-table">
          <thead>
            <tr>
              <th>Participante</th>
              <th>Corre</th>
              <th>Pronostica</th>
              <th>Elo inicial</th>
              <th>
                <span className="sr-only">Acción</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {adminState.roster.map((p) => (
              <tr key={p.id}>
                <td>
                  <div className="person-cell">
                    <ParticipantPhoto photo={p.photo} name={p.displayName} />
                    <div>
                      <strong>{p.displayName}</strong>
                      <small>
                        {p.nickname ?? "Sin apodo"} · #{p.id}
                      </small>
                    </div>
                  </div>
                </td>
                <td data-label="Corre">{p.canRace ? "Sí" : "No"}</td>
                <td data-label="Pronostica">{p.canBet ? "Sí" : "No"}</td>
                <td
                  data-label="Elo inicial"
                  className="rating"
                  title={compactRating(p.initialRating)}
                >
                  {compactRating(p.initialRating)}
                </td>
                <td>
                  {allowed ? (
                    <button
                      type="button"
                      disabled={blocked}
                      aria-label={`Editar inscripción #${p.id}`}
                      onClick={() => edit(p.id)}
                    >
                      Editar
                    </button>
                  ) : (
                    <span className="status-chip">Congelada</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {!adminState.roster.length && (
          <div className="empty-state">
            <h2>Aún no hay inscripciones</h2>
            <p>
              Añade personas del directorio. Las dos modalidades son
              independientes; ambas desmarcadas significan espectador.
            </p>
          </div>
        )}
      </div>
      <FocusPanel
        open={open}
        title={
          row ? `Editar inscripción · ${row.displayName}` : "Añadir inscripción"
        }
        blocked={command.blocked}
        onClose={close}
      >
        <CommandStatus command={command} />
        {!allowed ? (
          <p>La edición ya no admite cambios de inscripción.</p>
        ) : editing !== "new" && !row ? (
          <p role="alert">Esta inscripción ya no existe.</p>
        ) : (
          <>
            <form
              key={`${editing}:${state.stateVersion}`}
              onSubmit={(e) => {
                e.preventDefault();
                setValidation("");
                void save(new FormData(e.currentTarget));
              }}
            >
              <fieldset
                disabled={blocked || directory.isPending || directory.isError}
              >
                {row ? (
                  <p>
                    {row.displayName} · #{row.id}
                  </p>
                ) : (
                  <label>
                    Identidad del directorio
                    <select name="participantId" defaultValue="" required>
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
                {directory.isPending && <p>Cargando identidades…</p>}
                {directory.isError && (
                  <p role="alert">
                    No se pudo consultar el directorio. Cierra y vuelve a
                    intentar.
                  </p>
                )}
                <label className="check-option">
                  <input
                    type="checkbox"
                    name="canRace"
                    checked={canRace}
                    onChange={(e) => setCanRace(e.target.checked)}
                  />
                  Puede correr
                </label>
                <label className="check-option">
                  <input
                    type="checkbox"
                    name="canBet"
                    defaultChecked={row?.canBet ?? true}
                  />
                  Puede pronosticar
                </label>
                <p>Ambas opciones desmarcadas: espectador.</p>
                {canRace && (
                  <>
                    <label>
                      Elo inicial (sólo corredores)
                      <input
                        name="initialRating"
                        inputMode="decimal"
                        defaultValue={compactRating(
                          row?.initialRating ?? "1500.000000000000",
                        )}
                        required
                        pattern="[0-9]+(\.[0-9]{1,12})?"
                      />
                    </label>
                    <p className="help">
                      {row?.ratingSource === "historical_manual"
                        ? "Se conserva la fuente histórica validada si no cambias el valor."
                        : "1500 para un corredor nuevo. Cambiar el valor registra una asignación del organizador."}
                    </p>
                  </>
                )}
                {!!state.tournament.rounds.length && (
                  <p className="notice">
                    Cambiar modalidades o Elo, o añadir un corredor, invalida el
                    sorteo y su confirmación. Tendrás que generarlo y
                    confirmarlo de nuevo.
                  </p>
                )}
                <button type="submit" className="primary">
                  {row ? "Guardar inscripción" : "Confirmar inscripción"}
                </button>
              </fieldset>
              {validation && <p role="alert">{validation}</p>}
            </form>
            {row && (
              <div className="danger-zone">
                <h3>Retirar de esta edición</h3>
                <p>
                  Se conserva la identidad y su cuenta. Solo se permite en
                  borrador.
                </p>
                <button
                  type="button"
                  className="danger"
                  disabled={blocked || state.edition.status !== "draft"}
                  onClick={() => {
                    if (
                      window.confirm(
                        `¿Retirar a ${row.displayName} del roster de «${state.edition.title}»? Esto puede invalidar el sorteo.`,
                      )
                    ) {
                      submitted.current = true;
                      void command.submit(
                        `${A}/participants/${row.id}`,
                        "DELETE",
                        undefined,
                        state.stateVersion,
                      );
                    }
                  }}
                >
                  Retirar inscripción
                </button>
              </div>
            )}
          </>
        )}
      </FocusPanel>
    </>
  );
}
function Draw({
  state,
  adminState,
  command,
  disabled,
  navigate,
  identity,
}: Props) {
  const [start, setStart] = useState(false);
  const editions = useEditions(identity);
  const otherInProgress = editions.data?.some(
    (e) => e.id !== state.editionId && e.status === "in_progress",
  );
  const blocked = disabled || command.blocked,
    version = { expectedStateVersion: state.stateVersion },
    A = `/api/admin/editions/${state.editionId}`;
  const permitted = (name: string) =>
    adminState.allowedActions.some((a) => a.command === name && a.allowed);
  const racers = state.participants.filter((p) => p.canRace).length,
    preparing = ["draft", "prepared"].includes(state.edition.status),
    generated = !!state.tournament.rounds.length,
    confirmed = !!state.tournament.confirmedAt;
  const canStart = permitted("start") && editions.isSuccess && !otherInProgress;
  const anotherActive = adminState.allowedActions.find(
    (a) => a.command === "start",
  )?.reason;
  return (
    <>
      <p>
        El sorteo es aleatorio e independiente del Elo. Revisa los cruces y el
        orden de cada ronda antes de iniciar.
      </p>
      <ol className="steps">
        <li aria-current={!generated ? "step" : undefined}>1. Generar</li>
        <li aria-current={generated && !confirmed ? "step" : undefined}>
          2. Revisar y confirmar
        </li>
        <li aria-current={confirmed ? "step" : undefined}>
          {preparing ? "3. Iniciar" : "3. Inicio confirmado"}
        </li>
      </ol>
      {!generated ? (
        <div className="panel empty-state draw-empty">
          <span className="draw-symbol" aria-hidden="true">
            ♜
          </span>
          <h2>El cuadro está por escribirse</h2>
          <p>
            <strong>{racers} corredores inscritos</strong> · Se necesitan al
            menos 2 para generar el sorteo.
          </p>
          <p>
            Los pases directos se asignan por la estructura del cuadro. No
            cuentan como carreras ni victorias.
          </p>
          {permitted("generate") ? (
            <button
              type="button"
              className="primary"
              disabled={blocked}
              onClick={() =>
                void command.submit(`${A}/bracket/generate`, "POST", version)
              }
            >
              Generar sorteo
            </button>
          ) : (
            preparing && (
              <button
                type="button"
                disabled={blocked}
                onClick={() => navigate("roster")}
              >
                Completar inscripciones
              </button>
            )
          )}
        </div>
      ) : (
        <div className="panel bracket-panel">
          <Bracket
            byRound
            state={state}
            actions={
              permitted("order")
                ? (round, index) =>
                    round.matches.length > 1 && (
                      <button
                        type="button"
                        disabled={blocked || index === 0}
                        aria-label={`Subir C${round.matches[index]?.id}`}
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
                        ↑ Subir
                      </button>
                    )
                : undefined
            }
          />
          {preparing && (
            <div className="draw-actions">
              {!confirmed && permitted("confirm") && (
                <button
                  type="button"
                  className="primary"
                  disabled={blocked}
                  onClick={() =>
                    void command.submit(`${A}/bracket/confirm`, "POST", version)
                  }
                >
                  Confirmar bracket
                </button>
              )}
              {permitted("generate") && (
                <button
                  type="button"
                  disabled={blocked}
                  onClick={() => {
                    if (
                      window.confirm(
                        "¿Reemplazar el sorteo actual? Se perderá su confirmación.",
                      )
                    )
                      void command.submit(
                        `${A}/bracket/generate`,
                        "POST",
                        version,
                      );
                  }}
                >
                  Volver a sortear
                </button>
              )}
            </div>
          )}
        </div>
      )}
      {preparing ? (
        <div className="panel readiness">
          <h2>Antes del inicio oficial</h2>
          <ul className="checklist">
            <li>{racers >= 2 ? "✓" : "○"} Al menos dos corredores inscritos</li>
            <li>{generated ? "✓" : "○"} Sorteo generado y revisado</li>
            <li>{confirmed ? "✓" : "○"} Bracket confirmado</li>
            <li>
              {canStart ? "✓" : "○"} Inicio autorizado por el estado actual
            </li>
          </ul>
          <p>
            El inicio congela inscripciones, modalidades y Elo. Cada
            pronosticador recibirá 1,000 DC una sola vez.
          </p>
          <button
            type="button"
            className="primary"
            disabled={blocked || !canStart}
            onClick={() => setStart(true)}
          >
            Iniciar edición
          </button>
          {!canStart && (
            <p className="help">
              {otherInProgress
                ? "Ya hay otra edición en curso. Solo puede haber una a la vez."
                : !editions.isSuccess
                  ? "Consulta las ediciones antes de iniciar."
                  : !confirmed
                    ? "Genera y confirma el bracket para habilitar el inicio."
                    : (anotherActive ??
                      "No disponible en el estado actual.")}{" "}
              El servidor también comprobará que no haya otra edición en curso.
            </p>
          )}
        </div>
      ) : (
        <p className="notice">
          Estado: {editionStatus[state.edition.status]}. Inscripciones,
          modalidades y Elo congelados tras el inicio.
        </p>
      )}
      <FocusPanel
        open={start}
        title="Confirmación de inicio"
        blocked={command.blocked}
        onClose={() => setStart(false)}
      >
        <h3>Iniciar «{state.edition.title}»</h3>
        <p>
          Se congelarán roster, modalidades y Elo inicial. Cada pronosticador
          recibirá exactamente 1000 DC una sola vez. No se abrirán pronósticos.
        </p>
        <button
          type="button"
          className="primary"
          disabled={blocked || !canStart}
          onClick={() => {
            setStart(false);
            void command.submit(`${A}/start`, "POST", version);
          }}
        >
          Confirmar inicio oficial
        </button>
        <button
          type="button"
          disabled={command.blocked}
          onClick={() => setStart(false)}
        >
          Volver a revisar
        </button>
      </FocusPanel>
    </>
  );
}
