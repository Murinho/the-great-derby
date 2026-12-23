import {
  BroadcastTrack,
  BroadcastTracks,
  MAX_BROADCAST_AUDIO_BYTES,
  MAX_BROADCAST_TRACKS,
} from "@derby/contracts/tournament";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { z } from "zod";
import { HttpError, request } from "./lib/http.js";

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
}: {
  actor: number;
  id: number;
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
        Sube canciones para elegirlas desde los controles de la TV. MP3 o WAV,
        hasta 20 MB por archivo y {MAX_BROADCAST_TRACKS} canciones por edición.
      </p>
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
                    await client.invalidateQueries({
                      queryKey: ["broadcast-audio", `account:${actor}`, id],
                    });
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
        La reproducción se controla en cada TV y continúa al cambiar de escena.
      </small>
    </section>
  );
}

export function TVMusic({ id, volume }: { id: number; volume: number }) {
  const query = useTracks(`family:${id}`, id);
  const audio = useRef<HTMLAudioElement | null>(null);
  const [selected, setSelected] = useState("");
  const [playing, setPlaying] = useState(false);
  const [message, setMessage] = useState("");
  // Ignore an older play() failure after pause, switch, deletion or unmount.
  const generation = useRef(0);
  useEffect(() => {
    if (audio.current) audio.current.volume = volume;
  }, [volume]);
  useEffect(
    () => () => {
      generation.current++;
      audio.current?.pause();
    },
    [],
  );
  useEffect(() => {
    if (
      !selected ||
      !query.isSuccess ||
      query.isError ||
      !query.data ||
      query.data.some((track) => track.id === selected)
    )
      return;
    generation.current++;
    const player = audio.current;
    if (player) {
      player.pause();
      player.removeAttribute("src");
      player.load();
    }
    setPlaying(false);
    setSelected("");
    setMessage("Se eliminó la canción seleccionada.");
  }, [query.data, query.isSuccess, query.isError, selected]);
  return (
    <>
      <label>
        <span>Canción</span>
        <select
          aria-label="Canción de TV"
          value={selected}
          onChange={(e) => {
            generation.current++;
            audio.current?.pause();
            setPlaying(false);
            setMessage("");
            setSelected(e.target.value);
          }}
        >
          <option value="">Elegir canción</option>
          {query.data?.map((track) => (
            <option key={track.id} value={track.id}>
              {track.title}
            </option>
          ))}
        </select>
      </label>
      {/* Music has no spoken content to caption. */}
      {/* biome-ignore lint/a11y/useMediaCaption: optional instrumental/music player */}
      <audio
        ref={audio}
        preload="none"
        src={selected ? `/api/editions/${id}/audio/${selected}` : undefined}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => setPlaying(false)}
        onError={() => {
          setPlaying(false);
          setMessage(
            "No se pudo reproducir la canción. Elige otra o vuelve a intentar.",
          );
        }}
      />
      <button
        type="button"
        disabled={!selected}
        onClick={async () => {
          const player = audio.current;
          if (!player) return;
          const attempt = ++generation.current;
          setMessage("");
          if (playing) {
            player.pause();
            return;
          }
          try {
            if (player.error) player.load();
            if (player.ended) player.currentTime = 0;
            await player.play();
          } catch {
            if (attempt === generation.current)
              setMessage(
                "No se pudo iniciar el audio. Pulsa Reproducir para intentar de nuevo.",
              );
          }
        }}
      >
        {playing ? "Pausar" : "Reproducir / Continuar"}
      </button>
      <span role="status">
        {message ||
          (query.isError
            ? "Biblioteca sin actualizar; reintentando…"
            : query.data?.length === 0
              ? "Sube canciones desde Transmisión en administración."
              : "")}
      </span>
    </>
  );
}
