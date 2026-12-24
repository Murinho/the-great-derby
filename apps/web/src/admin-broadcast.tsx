import { AdminBroadcastAudio } from "./broadcast-audio.js";
import type { BroadcastInput } from "@derby/contracts/tournament";
import { useState } from "react";
import { BroadcastRenderer, sceneLabels } from "./broadcast-renderer.js";
import {
  type EditionCommandController,
  useBroadcast,
} from "./lib/tournament.js";

export function AdminBroadcast({
  actor,
  id,
  command,
  fresh,
  observedSceneVersion,
}: {
  actor: number;
  id: number;
  command: EditionCommandController;
  fresh: boolean;
  observedSceneVersion: string;
}) {
  const query = useBroadcast(`account:${actor}`, id);
  const [selected, setSelected] = useState("");
  const value = query.data;
  if (!value)
    return (
      <div className="panel">
        <p>
          {query.isError
            ? "No se pudo consultar la transmisión."
            : "Cargando transmisión…"}
        </p>
        <button type="button" onClick={() => void query.refetch()}>
          Consultar estado
        </button>
      </div>
    );
  const disabled =
    command.blocked || !fresh || query.isError || query.isFetching;
  const choice = value.eligibility.find((e) => e.scene === selected);
  const replay = value.eligibility.find((e) => e.scene === "victory");
  function submit(input: BroadcastInput) {
    void command.submit(`/api/admin/editions/${id}/broadcast`, "POST", input);
  }
  return (
    <div className="broadcast-console">
      <div className="broadcast-console-grid">
        <div>
          <div className="preview-label">
            <strong>Escena oficial · Vista previa</strong>
            <span>{fresh ? "Consola actualizada" : "Reconectando…"}</span>
          </div>
          <BroadcastRenderer
            snapshot={value}
            stale={!fresh}
            safe={BigInt(observedSceneVersion) > BigInt(value.sceneVersion)}
          />
          <p className="console-caption">
            La vista previa no confirma recepción en TV.
          </p>
          {query.isError && (
            <p role="alert">
              Mostrando el último estado. Consulta el estado antes de realizar
              cambios.
            </p>
          )}
          {(query.isError || !fresh) && (
            <button
              type="button"
              disabled={query.isFetching}
              onClick={() => void query.refetch()}
            >
              Consultar estado de transmisión
            </button>
          )}
        </div>
        <section className="panel presentation-controls">
          <h2>Presentación</h2>
          <fieldset
            className="presentation-mode"
            aria-label="Modo de presentación"
          >
            {(["automatic", "manual"] as const).map((mode) => (
              <button
                type="button"
                key={mode}
                aria-pressed={value.mode === mode}
                disabled={disabled}
                onClick={() =>
                  submit({
                    command: "neutral",
                    mode,
                    expectedSceneVersion: value.sceneVersion,
                  })
                }
              >
                {mode === "automatic" ? "Automático" : "Manual"}
              </button>
            ))}
          </fieldset>
          <p>
            Escena actual: <strong>{sceneLabels[value.scene]}</strong>
          </p>
          <p className="console-caption">
            {value.mode === "automatic"
              ? "Sigue el estado oficial y los tiempos del servidor."
              : "Una operación de carrera restablece el modo automático."}
          </p>
          <a
            className="button-link"
            href="/tv"
            target="_blank"
            rel="noreferrer"
          >
            Abrir TV ↗
          </a>
          <button
            type="button"
            disabled={disabled}
            onClick={() =>
              submit({
                command: "neutral",
                expectedSceneVersion: value.sceneVersion,
              })
            }
          >
            Omitir animación
          </button>
          <button
            type="button"
            disabled={disabled || !replay?.allowed}
            onClick={() => {
              if (replay?.refs.matchId && replay.refs.revisionId)
                submit({
                  command: "replay",
                  expectedSceneVersion: value.sceneVersion,
                  matchId: replay.refs.matchId,
                  revisionId: replay.refs.revisionId,
                  attemptId: replay.refs.attemptId,
                });
            }}
          >
            Repetir presentación
          </button>
          {!replay?.allowed && (
            <small>
              {replay?.reason ?? "Disponible con resultado vigente."}
            </small>
          )}
          <p className="tv-session-help">
            TV requiere su sesión familiar en otro navegador o perfil. Abre la
            dirección /tv allí e introduce el acceso familiar; no compartas la
            sesión de administración.
          </p>
        </section>
      </div>
      <AdminBroadcastAudio key={id} actor={actor} id={id} fresh={fresh} />
      <section className="panel scene-picker">
        <h2>Modo manual</h2>
        <p>Elige una escena compatible con el estado actual.</p>
        <div className="scene-options">
          {value.eligibility
            .filter((e) => e.allowed)
            .map((e) => (
              <div key={e.scene}>
                <button
                  type="button"
                  aria-pressed={selected === e.scene}
                  disabled={disabled || !e.allowed}
                  onClick={() => setSelected(e.scene)}
                >
                  {sceneLabels[e.scene]}
                </button>
                {!e.allowed && <small>{e.reason}</small>}
              </div>
            ))}
        </div>
        <details className="blocked-scenes">
          <summary>Ver escenas no disponibles</summary>
          <div className="scene-options">
            {value.eligibility
              .filter((e) => !e.allowed)
              .map((e) => (
                <div key={e.scene}>
                  <button type="button" disabled>
                    {sceneLabels[e.scene]}
                  </button>
                  <small>{e.reason}</small>
                </div>
              ))}
          </div>
        </details>
        <button
          type="button"
          className="primary"
          disabled={disabled || !choice?.allowed}
          onClick={() => {
            if (choice?.allowed)
              submit({
                command: "set_scene",
                scene: choice.scene,
                ...choice.refs,
                expectedSceneVersion: value.sceneVersion,
              });
          }}
        >
          Mostrar en TV
        </button>
        {!fresh && (
          <p role="status">
            Reconectando… · Mostrando el último estado. Espera a que la consola
            esté actualizada.
          </p>
        )}
      </section>
      <p className="console-caption">
        Cambiar de escena no inicia carreras ni modifica resultados.
      </p>
    </div>
  );
}
