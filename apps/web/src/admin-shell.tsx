import { type ReactNode, useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router";
import { AdminBroadcast } from "./admin-broadcast.js";
import { Directory } from "./admin-directory.js";
import { AdminEditionPage } from "./admin-edition.js";
import { editionStatus, FocusPanel } from "./admin-ui.js";
import { Leaderboard } from "./championships.js";
import countdownAudioUrl from "./assets/mariokart-countdown.wav";
import {
  CountdownAudioContext,
  useCountdownAudio,
} from "./lib/countdown-audio.js";
import {
  type EditionCommandController,
  useCommand,
  useEdition,
  useSelectedEdition,
} from "./lib/tournament.js";
import { RaceControl } from "./predictions.js";
import { Recovery } from "./recovery.js";
import { CommandStatus, NewEdition } from "./tournament.js";

const views = {
  editions: "Ediciones",
  people: "Participantes y cuentas",
  summary: "Resumen",
  data: "Datos",
  roster: "Inscripciones",
  draw: "Sorteo e inicio",
  race: "Control de carrera",
  recovery: "Recuperación y cierre",
  leaderboard: "Clasificación",
  broadcast: "Transmisión",
  new: "Nueva edición",
};
export type AdminView = keyof typeof views;
export function AdminSelection({
  actor,
  logout,
}: {
  actor: number;
  logout: ReactNode;
}) {
  const selection = useSelectedEdition(`account:${actor}`);
  const [params, setParams] = useSearchParams();
  const creation = useCommand(actor, 0, (receipt) =>
    setParams({ edition: String(receipt.result.editionId), view: "summary" }),
  );
  return (
    <AdminShell
      key={selection.id ?? 0}
      actor={actor}
      selection={selection}
      creation={creation}
      logout={logout}
      params={params}
    />
  );
}
function AdminShell({
  actor,
  selection,
  creation,
  logout,
  params,
}: {
  actor: number;
  selection: ReturnType<typeof useSelectedEdition>;
  creation: EditionCommandController;
  logout: ReactNode;
  params: URLSearchParams;
}) {
  const { id, editions } = selection;
  const [, setParams] = useSearchParams();
  const scopedCommand = useCommand(actor, id ?? 0);
  const command = id ? scopedCommand : creation;
  const [directoryBlocked, setDirectoryBlocked] = useState(false),
    [mobile, setMobile] = useState(false);
  const query = useEdition(`account:${actor}`, id ?? 0, true);
  const titleRef = useRef<HTMLHeadingElement>(null),
    initial = useRef(true);
  const raw = params.get("view"),
    view: AdminView =
      raw && raw in views
        ? (raw as AdminView)
        : params.has("edition")
          ? "summary"
          : "editions";
  const blocked = command.blocked || creation.blocked || directoryBlocked;
  // The edition-scoped command controller survives tab changes. A pending race
  // write must not lock navigation or the independently versioned TV audio.
  const navigationBlocked = creation.blocked || directoryBlocked;
  const selected = editions.data?.find((e) => e.id === id);
  const state = query.data?.state;
  const countdownAudio = useCountdownAudio(state, command.status);
  const status = state?.edition.status ?? selected?.status;
  function navigate(next: AdminView, edition = id) {
    if (navigationBlocked || (edition !== id && command.blocked)) return;
    setMobile(false);
    setParams({ ...(edition ? { edition: String(edition) } : {}), view: next });
  }
  useEffect(() => {
    if (!initial.current && titleRef.current?.textContent === views[view])
      titleRef.current.focus();
    initial.current = false;
  }, [view]);
  const navigation = (
    <>
      <p className="nav-group-label">Administración</p>
      {(["editions", "people"] as const).map((v) => (
        <button
          type="button"
          key={v}
          className="admin-nav-button"
          aria-current={
            view === v || (v === "editions" && view === "new")
              ? "page"
              : undefined
          }
          disabled={navigationBlocked}
          onClick={() => navigate(v)}
        >
          {views[v]}
        </button>
      ))}
      <p className="nav-group-label">Edición seleccionada</p>
      <div className="edition-context">
        <strong>
          {state?.edition.title ?? selected?.title ?? "Selecciona una edición"}
        </strong>
        {status && <span>{editionStatus[status]}</span>}
      </div>
      {(
        [
          "summary",
          "data",
          "roster",
          "draw",
          "race",
          "leaderboard",
          "broadcast",
          "recovery",
        ] as const
      ).map((v) => (
        <button
          type="button"
          key={v}
          className="admin-nav-button"
          aria-current={view === v ? "page" : undefined}
          disabled={navigationBlocked || !id}
          onClick={() => navigate(v)}
        >
          {views[v]}
        </button>
      ))}
    </>
  );
  return (
    <div className="admin-shell">
      <a className="skip-link" href="#admin-content">
        Saltar al contenido
      </a>
      <div className="admin-sidebar">
        <div className="admin-brand">
          <span aria-hidden="true">♜</span>
          <strong>
            Gran Derby
            <br />
            Navideño
          </strong>
          <small>Consola del organizador</small>
        </div>
        <nav aria-label="Administración">{navigation}</nav>
        <div className="sidebar-bottom">
          <a href="/">Vista de participantes ↗</a>
          <small>Los saldos en $ son puntos ficticios.</small>
        </div>
      </div>
      <div className="admin-body">
        <div className="admin-topbar">
          <button
            type="button"
            className="mobile-menu"
            onClick={() => setMobile(true)}
          >
            ☰ Menú
          </button>
          <div>
            <small>Edición seleccionada</small>
            <strong>
              {state?.edition.title ?? selected?.title ?? "Sin edición"}
            </strong>
            {status && (
              <span className="status-chip">
                {editionStatus[status]}
                {state?.edition.pausedAt ? " · Pausada" : ""}
              </span>
            )}
          </div>
          <div className="shell-logout">{logout}</div>
        </div>
        <FocusPanel
          open={mobile}
          title="Navegación"
          onClose={() => setMobile(false)}
        >
          <div className="mobile-navigation">
            <nav aria-label="Navegación móvil">{navigation}</nav>
          </div>
        </FocusPanel>
        <div className="admin-content" id="admin-content">
          <nav className="breadcrumb" aria-label="Ruta de navegación">
            <span>Administración</span>
            <span aria-hidden="true">/</span>
            {!["editions", "people", "new"].includes(view) && (
              <>
                <span>{state?.edition.title ?? selected?.title}</span>
                <span aria-hidden="true">/</span>
              </>
            )}
            <span aria-current="page">{views[view]}</span>
          </nav>
          <h1 data-page-title ref={titleRef} tabIndex={-1}>
            {views[view]}
          </h1>
          {/* biome-ignore lint/a11y/useMediaCaption: the equivalent visual countdown is shown in Control de carrera and TV; this cue contains no speech. */}
          <audio
            className="admin-countdown-audio"
            ref={countdownAudio.ref}
            src={countdownAudioUrl}
            preload="auto"
            onError={countdownAudio.failed}
            onWaiting={countdownAudio.interrupted}
          />
          {countdownAudio.error && <p role="status">{countdownAudio.error}</p>}
          {(creation.blocked ||
            view === "new" ||
            (view === "summary" && command.status === "idle")) && (
            <CommandStatus command={creation} />
          )}
          {!!id && !params.has("person") && !params.has("enrollment") && (
            <CommandStatus command={command} />
          )}
          {view === "new" && (
            <>
              <p>
                Prepara una nueva edición del torneo familiar. El año será único
                y no se podrá modificar.
              </p>
              <NewEdition
                command={creation}
                disabled={blocked && !creation.blocked}
              />
            </>
          )}
          {view === "editions" && (
            <>
              <div className="page-actions">
                <p>Elige la edición que quieres preparar o consultar.</p>
                <button
                  type="button"
                  className="primary"
                  disabled={blocked}
                  onClick={() => navigate("new")}
                >
                  Nueva edición
                </button>
              </div>
              {editions.isPending ? (
                <p role="status">Cargando ediciones…</p>
              ) : editions.isError ? (
                <div className="notice">
                  <p role="alert">No se pudieron consultar las ediciones.</p>
                  <button type="button" onClick={() => void editions.refetch()}>
                    Reconsultar ediciones
                  </button>
                </div>
              ) : (
                <div className="edition-grid">
                  {editions.data?.map((e) => (
                    <article className="panel edition-card" key={e.id}>
                      <p className="eyebrow">Edición {e.year}</p>
                      <h2>{e.title}</h2>
                      <span className="status-chip">
                        {editionStatus[e.status]}
                      </span>
                      <button
                        type="button"
                        disabled={blocked}
                        onClick={() => navigate("summary", e.id)}
                      >
                        {e.id === id
                          ? "Ver edición seleccionada"
                          : "Seleccionar edición"}
                      </button>
                    </article>
                  ))}
                  {!editions.data?.length && (
                    <div className="panel empty-state">
                      <h2>La próxima Navidad empieza aquí</h2>
                      <p>
                        Crea una edición para preparar las inscripciones y el
                        sorteo.
                      </p>
                    </div>
                  )}
                </div>
              )}
            </>
          )}
          <Directory
            visible={view === "people"}
            editionId={id ?? 0}
            command={command}
            disabled={
              creation.blocked || editions.isPending || editions.isError
            }
            onBlockedChange={setDirectoryBlocked}
          />
          {!["editions", "people", "new"].includes(view) &&
            (!id ? (
              <p>Selecciona una edición en Ediciones para continuar.</p>
            ) : query.isPending ? (
              <p role="status">Cargando edición…</p>
            ) : !query.data?.admin ? (
              <div className="notice">
                <p role="alert">
                  No se pudo consultar la edición. Las acciones están bloqueadas
                  hasta recuperar el estado.
                </p>
                <button type="button" onClick={() => void query.refetch()}>
                  Reconsultar edición
                </button>
              </div>
            ) : (
              <CountdownAudioContext value={countdownAudio}>
                {query.isError && (
                  <div className="notice">
                    <p role="alert">
                      No se pudo actualizar la edición. Mostrando el último
                      estado.
                    </p>
                    <button type="button" onClick={() => void query.refetch()}>
                      Reconsultar edición
                    </button>
                  </div>
                )}
                <p className="connection-state">
                  {query.fresh
                    ? "● Conectado"
                    : "Reconectando… · Mostrando el último estado"}{" "}
                  · Versión {query.data.state.stateVersion}
                </p>
                {view === "broadcast" ? (
                  <AdminBroadcast
                    actor={actor}
                    id={id}
                    command={command}
                    fresh={query.fresh && !query.isFetching}
                    observedSceneVersion={query.observedSceneVersion}
                  />
                ) : view === "recovery" ? (
                  <Recovery
                    state={query.data.state}
                    admin={query.data.admin}
                    command={command}
                    fresh={query.fresh && !query.isFetching}
                  />
                ) : view === "leaderboard" ? (
                  <Leaderboard state={query.data.state} />
                ) : view === "race" ? (
                  <RaceControl
                    state={query.data.state}
                    admin={query.data.admin}
                    command={command}
                    actor={actor}
                    fresh={query.fresh && !query.isFetching}
                  />
                ) : (
                  <AdminEditionPage
                    key={`${id}:${view}`}
                    view={view}
                    state={query.data.state}
                    adminState={query.data.admin}
                    command={command}
                    disabled={
                      creation.blocked || directoryBlocked || !query.fresh
                    }
                    identity={`account:${actor}`}
                    navigate={navigate}
                  />
                )}
              </CountdownAudioContext>
            ))}
        </div>
      </div>
    </div>
  );
}
