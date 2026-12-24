import type { EditionSnapshot } from "@derby/contracts/tournament";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import type { EditionCommandController } from "./tournament.js";

export const CountdownAudioContext = createContext<{
  play: () => void;
  stop: () => void;
} | null>(null);

export function useCountdownAudioControls() {
  const controls = useContext(CountdownAudioContext);
  if (!controls) throw new Error("Countdown audio requires the admin shell");
  return controls;
}

export function useCountdownAudio(
  state: EditionSnapshot | undefined,
  status: EditionCommandController["status"],
) {
  const ref = useRef<HTMLAudioElement>(null);
  const playing = useRef<{
    editionId: number;
    matchId: number;
    stateVersion: string;
    attemptId: number | null;
  } | null>(null);
  const [error, setError] = useState("");
  const stop = useCallback(() => {
    playing.current = null;
    const audio = ref.current;
    if (!audio) return;
    audio.pause();
    if (audio.readyState > 0 && audio.currentTime !== 0) audio.currentTime = 0;
  }, []);
  useEffect(() => {
    const audio = ref.current;
    return () => {
      playing.current = null;
      audio?.pause();
    };
  }, []);
  useEffect(() => {
    const local = playing.current;
    if (!local) return;
    if (!state) {
      stop();
      return;
    }
    const match = state.currentMatch;
    if (
      status === "rejected" ||
      status === "unknown" ||
      state.edition.pausedAt ||
      state.editionId !== local.editionId ||
      match?.id !== local.matchId ||
      (BigInt(state.stateVersion) > BigInt(local.stateVersion) &&
        (match.status !== "attempt_active" ||
          match.attempt?.status !== "active" ||
          (local.attemptId !== null && match.attempt.id !== local.attemptId)))
    ) {
      stop();
    } else if (match.attempt?.status === "active") {
      local.attemptId = match.attempt.id;
    }
  }, [state, status, stop]);
  function failed() {
    stop();
    setError(
      "No se pudo reproducir el sonido. Sigue la cuenta regresiva en pantalla.",
    );
  }
  function play() {
    const audio = ref.current;
    const match = state?.currentMatch;
    if (!audio || !state || !match) return;
    // Never let a cold or stalled download produce a delayed start signal.
    if (audio.readyState < HTMLMediaElement.HAVE_ENOUGH_DATA) {
      failed();
      return;
    }
    stop();
    setError("");
    const local = {
      editionId: state.editionId,
      matchId: match.id,
      stateVersion: state.stateVersion,
      attemptId: null,
    };
    playing.current = local;
    try {
      // No await: play() must run in the initiating click's user activation.
      void audio.play().catch(() => {
        if (playing.current === local) failed();
      });
    } catch {
      failed();
    }
  }
  function interrupted() {
    if (playing.current && !ref.current?.seeking) failed();
  }
  return { ref, play, stop, error, failed, interrupted };
}
