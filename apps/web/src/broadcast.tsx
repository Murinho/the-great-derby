import { TVMusic } from "./broadcast-audio.js";
import { useCallback, useEffect, useRef, useState } from "react";
import { BroadcastRenderer } from "./broadcast-renderer.js";
import { AuthSurface, useSession } from "./lib/auth.js";
import { useServerNow } from "./lib/clock.js";
import { useBroadcast } from "./lib/tournament.js";
import "./broadcast.css";

function TV({ id }: { id: number }) {
  const query = useBroadcast(`family:${id}`, id, true);
  const [controls, setControls] = useState(true),
    [volume, setVolume] = useState(0.35),
    [message, setMessage] = useState("");
  const audio = useRef<AudioContext | null>(null),
    lastSignal = useRef<number | null>(null),
    timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const snapshot = query.data;
  const now = useServerNow(snapshot?.serverTime ?? new Date(0).toISOString());
  const attempt = snapshot?.currentCompetitionState.currentMatch?.attempt;
  useEffect(
    () => () => {
      clearTimeout(timer.current);
      void audio.current?.close();
    },
    [],
  );
  useEffect(() => {
    if (!query.fresh || !attempt || attempt.status !== "active") return;
    const elapsed = now - Date.parse(attempt.startsAt);
    if (
      elapsed >= 0 &&
      elapsed < 500 &&
      lastSignal.current !== attempt.id &&
      audio.current?.state === "running"
    ) {
      lastSignal.current = attempt.id;
      const ctx = audio.current,
        oscillator = ctx.createOscillator(),
        gain = ctx.createGain();
      oscillator.connect(gain);
      gain.connect(ctx.destination);
      gain.gain.value = volume;
      oscillator.frequency.value = 660;
      oscillator.start();
      oscillator.stop(ctx.currentTime + 0.25);
      oscillator.onended = () => {
        oscillator.disconnect();
        gain.disconnect();
      };
    }
  }, [query.fresh, attempt, now, volume]);
  const activateAudio = () => {
    try {
      audio.current ??= new AudioContext();
      void audio.current.resume().catch(() => {});
    } catch {
      /* The start signal is optional. */
    }
  };
  const reveal = useCallback(() => {
    setControls(true);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setControls(false), 4000);
  }, []);
  useEffect(() => {
    const show = () => reveal();
    window.addEventListener("pointermove", show);
    window.addEventListener("keydown", show);
    timer.current = setTimeout(() => setControls(false), 4000);
    return () => {
      clearTimeout(timer.current);
      window.removeEventListener("pointermove", show);
      window.removeEventListener("keydown", show);
    };
  }, [reveal]);
  if (!snapshot)
    return (
      <div className="tv-access">
        <h1>Gran Derby Navideño</h1>
        <p>
          {query.isError
            ? "No se pudo consultar la transmisión."
            : "Preparando la transmisión…"}
        </p>
      </div>
    );
  return (
    <div className="tv-output">
      <BroadcastRenderer
        leaderboardVariant="tv"
        snapshot={snapshot}
        stale={!query.fresh}
        // Ordinary state reconciliation keeps the rows mounted. A newer scene
        // invalidates the celebration immediately, even if its read fails.
        safe={
          BigInt(query.observedSceneVersion) > BigInt(snapshot.sceneVersion) &&
          [
            "victory",
            "bracket",
            "leaderboard",
            "awards",
            "race_champion",
            "coin_champion",
          ].includes(snapshot.scene)
        }
      />
      <div
        role="toolbar"
        aria-label="Controles locales de TV"
        className={`tv-local-controls ${controls ? "visible" : ""}`}
        onFocus={reveal}
        onClick={() => {
          reveal();
          activateAudio();
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") activateAudio();
        }}
      >
        <button
          type="button"
          onClick={async () => {
            try {
              if (document.fullscreenElement) await document.exitFullscreen();
              else await document.documentElement.requestFullscreen();
              setMessage("");
            } catch {
              setMessage(
                "Pantalla completa no disponible. Puedes usar el modo de pantalla del navegador.",
              );
            }
          }}
        >
          Pantalla completa
        </button>
        <label>
          <span>Volumen</span>
          <input
            aria-label="Volumen local de TV"
            type="range"
            min="0"
            max="1"
            step="0.01"
            value={volume}
            onChange={(e) => setVolume(Number(e.target.value))}
          />
        </label>
        <TVMusic id={id} volume={volume} />
        <span role="status">{message}</span>
      </div>
    </div>
  );
}
function FamilyTV() {
  const s = useSession().data;
  return s?.kind === "family_viewer" ? (
    <TV key={s.editionId} id={s.editionId} />
  ) : null;
}
export default function Broadcast() {
  return (
    <AuthSurface mode="family">
      <FamilyTV />
    </AuthSurface>
  );
}
