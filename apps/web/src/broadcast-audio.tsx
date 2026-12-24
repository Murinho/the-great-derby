import {
  type BroadcastAudioCommand,
  BroadcastAudioPlayback,
  BroadcastTrack,
  BroadcastTracks,
  MAX_BROADCAST_AUDIO_BYTES,
  MAX_BROADCAST_TRACKS,
} from "@derby/contracts/tournament";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";
import { z } from "zod";
import { HttpError, request } from "./lib/http.js";

function usePlayback(actor: string, id: number) {
  return useQuery({
    queryKey: ["broadcast-audio-playback", actor, id],
    queryFn: ({ signal }) =>
      request(
        `/api/editions/${id}/audio/playback`,
        BroadcastAudioPlayback,
        "GET",
        undefined,
        signal,
      ),
    refetchInterval: 2000,
    refetchIntervalInBackground: true,
    retry: false,
    structuralSharing: (old, next) => {
      const previous = old as BroadcastAudioPlayback | undefined;
      const current = next as BroadcastAudioPlayback;
      return previous && BigInt(previous.version) > BigInt(current.version)
        ? previous
        : current;
    },
  });
}

function AdminAudioControls({
  actor,
  id,
  fresh,
  tracks,
}: {
  actor: number;
  id: number;
  fresh: boolean;
  tracks: BroadcastTrack[];
}) {
  const query = usePlayback(`account:${actor}`, id);
  const client = useQueryClient();
  const [pending, setPending] = useState(false);
  const busy = useRef(false);
  const [message, setMessage] = useState("");
  const [volume, setVolume] = useState<number | null>(null);
  const state = query.data;
  const disabled = pending || !fresh || !state || query.isError;
  async function send(input: BroadcastAudioCommand) {
    if (disabled || busy.current || !state || !navigator.onLine) return;
    busy.current = true;
    setPending(true);
    setMessage("");
    try {
      const value = await request(
        `/api/admin/editions/${id}/audio/playback`,
        BroadcastAudioPlayback,
        "PUT",
        { ...input, expectedVersion: state.version },
      );
      await client.cancelQueries({
        queryKey: ["broadcast-audio-playback", `account:${actor}`, id],
      });
      client.setQueryData(
        ["broadcast-audio-playback", `account:${actor}`, id],
        value,
      );
      setMessage("Orden de audio guardada para las TV.");
    } catch (error) {
      setMessage(
        error instanceof HttpError && error.code === "STALE_COMMAND"
          ? "El audio cambió desde otra consola. Revisa el estado actualizado antes de intentarlo de nuevo."
          : "No se confirmó la orden. Consulta el estado actualizado antes de intentarlo de nuevo.",
      );
      await query.refetch();
    } finally {
      busy.current = false;
      setPending(false);
      setVolume(null);
    }
  }
  return (
    <div className="broadcast-audio-controls">
      <label>
        Canción
        <select
          aria-label="Canción de TV"
          value={state?.trackId ?? ""}
          disabled={disabled}
          onChange={(event) =>
            void send({
              command: "select",
              trackId: event.target.value || null,
            })
          }
        >
          <option value="">Elegir canción</option>
          {tracks.map((track) => (
            <option key={track.id} value={track.id}>
              {track.title}
            </option>
          ))}
        </select>
      </label>
      <div className="broadcast-audio-buttons">
        <button
          type="button"
          disabled={disabled || !state?.trackId}
          onClick={() => void send({ command: "play" })}
        >
          Reproducir / Continuar
        </button>
        <button
          type="button"
          disabled={disabled || !state?.trackId || !state.playing}
          onClick={() => void send({ command: "pause" })}
        >
          Pausar
        </button>
      </div>
      <label>
        Volumen de TV · {volume ?? state?.volume ?? 35}%
        <input
          aria-label="Volumen de TV"
          type="range"
          min="0"
          max="100"
          step="1"
          value={volume ?? state?.volume ?? 35}
          disabled={disabled}
          onChange={(event) => setVolume(Number(event.target.value))}
          onPointerUp={(event) =>
            void send({
              command: "volume",
              volume: Number(event.currentTarget.value),
            })
          }
          onKeyUp={(event) => {
            if (
              [
                "ArrowLeft",
                "ArrowRight",
                "ArrowUp",
                "ArrowDown",
                "Home",
                "End",
                "PageUp",
                "PageDown",
              ].includes(event.key)
            )
              void send({
                command: "volume",
                volume: Number(event.currentTarget.value),
              });
          }}
          onBlur={(event) => {
            if (volume !== null)
              void send({
                command: "volume",
                volume: Number(event.currentTarget.value),
              });
          }}
        />
      </label>
      <p role="status">
        {query.isError
          ? "No se pudo actualizar el control de audio. Reintentando…"
          : message ||
            (!state
              ? "Consultando audio…"
              : state.playing
                ? "Reproducción solicitada."
                : "Audio pausado.")}
      </p>
      <small>
        Las órdenes se aplican a las TV de esta edición; no confirman que sus
        altavoces estén sonando. Si el navegador bloquea el audio, pulsa
        Pantalla completa en la TV. Al terminar, pulsa Reproducir para volver al
        inicio.
      </small>
    </div>
  );
}

function useTracks(actor: string, id: number) {
  return useQuery({
    queryKey: ["broadcast-audio", actor, id],
    queryFn: ({ signal }) =>
      request(
        `/api/editions/${id}/audio`,
        BroadcastTracks,
        "GET",
        undefined,
        signal,
      ),
    refetchInterval: 10000,
    retry: false,
  });
}

export function AdminBroadcastAudio({
  actor,
  id,
  fresh,
}: {
  actor: number;
  id: number;
  fresh: boolean;
}) {
  const query = useTracks(`account:${actor}`, id);
  const client = useQueryClient();
  const [pending, setPending] = useState(false);
  const [removing, setRemoving] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const intent = useRef<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  return (
    <section className="panel broadcast-audio-library">
      <h2>Música de TV</h2>
      <p>
        Elige y controla la música de las TV desde aquí. Sube archivos MP3 o
        WAV, hasta 20 MB por archivo y {MAX_BROADCAST_TRACKS} canciones por
        edición.
      </p>
      <AdminAudioControls
        actor={actor}
        id={id}
        fresh={fresh && !query.isError}
        tracks={query.data ?? []}
      />
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (!file || pending || removing) return;
          if (!file.size || file.size > MAX_BROADCAST_AUDIO_BYTES) {
            setMessage("Elige un archivo de audio de hasta 20 MB.");
            return;
          }
          intent.current ??= crypto.randomUUID();
          const body = new FormData();
          body.append("audio", file);
          setPending(true);
          setMessage("");
          try {
            await request(
              `/api/admin/editions/${id}/audio/${intent.current}`,
              BroadcastTrack,
              "PUT",
              body,
              undefined,
              {},
              300_000,
            );
            setMessage("Canción disponible en TV.");
            setFile(null);
            intent.current = null;
            if (input.current) input.current.value = "";
            await client.invalidateQueries({
              queryKey: ["broadcast-audio", `account:${actor}`, id],
            });
          } catch (error) {
            setMessage(
              error instanceof HttpError && error.code === "AUDIO_TRACK_DELETED"
                ? "Esta canción se eliminó. Selecciona de nuevo el archivo para volver a subirlo."
                : error instanceof HttpError &&
                    error.code === "AUDIO_INVALID_FILE"
                  ? "El archivo no es un MP3 o WAV válido."
                  : error instanceof HttpError &&
                      error.code === "AUDIO_LIBRARY_FULL"
                    ? "La biblioteca ya tiene 20 canciones."
                    : error instanceof HttpError && error.status === 413
                      ? "El archivo supera los 20 MB."
                      : "No se confirmó la subida. Puedes reintentar el mismo archivo sin duplicarlo.",
            );
          } finally {
            setPending(false);
          }
        }}
      >
        <label>
          Archivo de audio
          <input
            ref={input}
            type="file"
            accept="audio/mpeg,audio/wav,.mp3,.wav"
            disabled={pending || !!removing}
            onChange={(e) => {
              setFile(e.target.files?.[0] ?? null);
              intent.current = null;
              setMessage("");
            }}
          />
        </label>
        <button
          type="submit"
          disabled={
            !file ||
            pending ||
            !!removing ||
            (query.data?.length ?? 0) >= MAX_BROADCAST_TRACKS
          }
        >
          {pending ? "Subiendo canción…" : "Subir canción"}
        </button>
      </form>
      <p role="status">{message}</p>
      {query.isError && (
        <p role="alert">
          No se pudo actualizar la biblioteca. Se consultará de nuevo
          automáticamente.
        </p>
      )}
      {query.data?.length ? (
        <ul>
          {query.data.map((track) => (
            <li key={track.id}>
              <span>{track.title}</span>
              <button
                type="button"
                aria-label={`Eliminar ${track.title}`}
                disabled={pending || !!removing}
                onClick={async () => {
                  setRemoving(track.id);
                  setMessage("");
                  try {
                    await request(
                      `/api/admin/editions/${id}/audio/${track.id}`,
                      z.null(),
                      "DELETE",
                    );
                    setMessage(`Se eliminó ${track.title}.`);
                  } catch {
                    setMessage(
                      "No se confirmó la eliminación. Revisa la lista o vuelve a intentarlo.",
                    );
                  } finally {
                    await Promise.all([
                      client.invalidateQueries({
                        queryKey: ["broadcast-audio", `account:${actor}`, id],
                      }),
                      client.invalidateQueries({
                        queryKey: [
                          "broadcast-audio-playback",
                          `account:${actor}`,
                          id,
                        ],
                      }),
                    ]);
                    setRemoving(null);
                  }
                }}
              >
                {removing === track.id ? "Eliminando…" : "Eliminar"}
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p>Todavía no hay canciones disponibles.</p>
      )}
      <small>
        La música suena en las TV y continúa al cambiar de escena. Seleccionar
        otra canción la deja pausada hasta pulsar Reproducir.
      </small>
    </section>
  );
}

/** The admin sends intent; this media element remains mounted across TV scenes. */
export function useTVMusic(id: number) {
  const query = usePlayback(`family:${id}`, id);
  const [player, setPlayer] = useState<HTMLAudioElement | null>(null);
  const desired = useRef<BroadcastAudioPlayback | null>(null);
  const transport = useRef("");
  const generation = useRef(0);
  const [message, setMessage] = useState("");
  const sync = useCallback(() => {
    const target = desired.current;
    if (!player || !target?.trackId) return;
    const attempt = ++generation.current;
    setMessage("");
    if (!target.playing) {
      player.pause();
      return;
    }
    if (player.error) player.load();
    if (player.ended) player.currentTime = 0;
    void player.play().catch((error: unknown) => {
      if (attempt !== generation.current) return;
      setMessage(
        error instanceof DOMException && error.name === "NotAllowedError"
          ? "Audio bloqueado por el navegador. Pulsa Pantalla completa para habilitarlo."
          : "No se pudo reproducir el audio. Reintenta desde Transmisión o elige otra canción.",
      );
    });
  }, [player]);
  useEffect(() => {
    const state = query.data;
    if (!state || !player) return;
    desired.current = state;
    player.volume = state.volume / 100;
    const next = state.transportVersion;
    if (transport.current === next) return;
    transport.current = next;
    generation.current++;
    if (!state.trackId) {
      player.pause();
      player.removeAttribute("src");
      player.load();
      setMessage("");
      return;
    }
    const source = `/api/editions/${id}/audio/${state.trackId}`;
    if (player.getAttribute("src") !== source) {
      player.pause();
      player.src = source;
      player.load();
    }
    sync();
  }, [id, query.data, player, sync]);
  useEffect(() => {
    return () => {
      generation.current++;
      transport.current = "";
      player?.pause();
      player?.removeAttribute("src");
      player?.load();
    };
  }, [player]);
  return {
    activate: sync,
    volume: (query.data?.volume ?? 35) / 100,
    message:
      message ||
      (query.isError ? "Control de audio sin actualizar; reintentando…" : ""),
    element: (
      // Music has no spoken content to caption. Never expose native TV controls.
      // biome-ignore lint/a11y/useMediaCaption: uploaded TV soundtrack
      <audio
        ref={setPlayer}
        preload="metadata"
        onError={() =>
          setMessage(
            "No se pudo cargar el audio. Elige otra canción desde Transmisión.",
          )
        }
      />
    ),
  };
}
