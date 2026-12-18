import type {
  BroadcastScene,
  BroadcastSnapshot,
  EditionSnapshot,
} from "@derby/contracts/tournament";
import { LayoutGroup, motion, useReducedMotion } from "motion/react";
import { BroadcastPortrait, DerbyCrest, Trophy } from "./broadcast-art.js";
import { presentationPhase, tvWealth } from "./lib/presentation.js";
import { useServerNow } from "./lib/clock.js";
import "./broadcast.css";

export const sceneLabels: Record<BroadcastScene, string> = {
  welcome: "Bienvenida",
  participant_intro: "Presentación de participante",
  draw: "Revelación del sorteo",
  bracket: "Cuadro del torneo",
  versus: "Cara a cara",
  betting_open: "Apuestas abiertas",
  betting_closed: "Apuestas cerradas",
  countdown: "Cuenta atrás",
  racing: "Carrera en curso",
  repeat: "La carrera se repite",
  victory: "Victoria confirmada",
  upset: "Victoria sorpresa",
  leaderboard: "Clasificación DC",
  grand_final: "Gran final",
  race_champion: "Campeón del Derby",
  coin_champion: "Campeón Derby Coins",
  awards: "Dos campeonatos · Una gran noche",
  closing: "¡Gracias por correr juntos!",
  intermission: "En breve",
  correction: "Resultado en revisión",
};
type Match = NonNullable<EditionSnapshot["currentMatch"]>;
const amount = (v: string) => BigInt(v).toLocaleString("es-MX");
function odds(v: string) {
  return `${v.slice(0, -2) || "0"}.${v.slice(-2)}×`;
}
function probability(v: string) {
  const n = ((BigInt(v.replace(".", "")) * 10000n) / 10n ** 30n)
    .toString()
    .padStart(3, "0");
  return `${n.slice(0, -2)}.${n.slice(-2)}%`;
}
function person(state: EditionSnapshot, id?: number | null) {
  return state.participants.find((p) => p.id === id);
}
function opponents(state: EditionSnapshot, match: Match) {
  return [
    match.odds?.profileA ??
      match.result?.profileA ??
      person(
        state,
        match.a.kind === "participant" ? match.a.participantId : null,
      ),
    match.odds?.profileB ??
      match.result?.profileB ??
      person(
        state,
        match.b.kind === "participant" ? match.b.participantId : null,
      ),
  ];
}
function TVLeaderboard({
  state,
  match,
  now,
  startedAt,
}: {
  state: EditionSnapshot;
  match?: Match;
  now: number;
  startedAt: number;
}) {
  const reduced = useReducedMotion();
  const elapsed = Math.max(0, now - startedAt);
  const result = match?.result;
  const baseline = result?.rankingBefore,
    after = result?.rankingAfter;
  const valid =
    !!baseline &&
    !!after &&
    state.ranking.length === after.length &&
    state.ranking.every((r) =>
      after.some(
        (a) =>
          r.participantId === a.participantId &&
          r.wealth === a.wealth &&
          r.rank === a.rank,
      ),
    );
  const pages = Math.max(1, Math.ceil(state.ranking.length / 6));
  const page = Math.floor(elapsed / 10000) % pages;
  const current = state.ranking.slice(page * 6, page * 6 + 6);
  const animate =
    !reduced &&
    valid &&
    elapsed < 3300 &&
    page === 0 &&
    current.every((r) =>
      baseline?.some((b) => b.participantId === r.participantId),
    );
  const rows =
    animate && elapsed < 1000
      ? [...current].sort(
          (a, b) =>
            (baseline?.findIndex((r) => r.participantId === a.participantId) ??
              0) -
            (baseline?.findIndex((r) => r.participantId === b.participantId) ??
              0),
        )
      : current;
  return (
    <div className="tv-leaderboard">
      <div className="tv-ranking-head">
        <span>Puesto</span>
        <span>Participante</span>
        <span>Patrimonio</span>
        <span>Cambio</span>
      </div>
      <LayoutGroup>
        {rows.map((row) => {
          const before = valid
            ? baseline?.find((b) => b.participantId === row.participantId)
            : null;
          const delta = before ? before.rank - row.rank : null;
          const p = person(state, row.participantId);
          return (
            <motion.div
              layout={reduced ? false : "position"}
              transition={{ layout: { duration: 1.5, ease: "easeInOut" } }}
              className="tv-ranking-row"
              key={row.participantId}
            >
              <strong>
                {animate && elapsed < 1000 ? before?.rank : row.rank}
              </strong>
              <span className="tv-ranking-person">
                {p && (
                  <BroadcastPortrait value={p.character} name={p.displayName} />
                )}
                <b>{row.displayName}</b>
              </span>
              <b className="tv-coins" title={`${amount(row.wealth)} DC`}>
                {tvWealth(
                  animate && elapsed < 500
                    ? (before?.wealth ?? row.wealth)
                    : row.wealth,
                )}{" "}
                <small>DC</small>
              </b>
              <span
                className="tv-rank-change"
                style={{ opacity: !animate || elapsed >= 2800 ? 1 : 0 }}
              >
                {!animate || elapsed >= 2800
                  ? delta === null
                    ? "—"
                    : delta > 0
                      ? `↑ ${delta}`
                      : delta < 0
                        ? `↓ ${-delta}`
                        : "—"
                  : ""}
              </span>
            </motion.div>
          );
        })}
      </LayoutGroup>
      {!rows.length && <p>Aún no hay clasificación.</p>}
      <p className="tv-page">
        {page * 6 + 1}–{Math.min(page * 6 + 6, state.ranking.length)} de{" "}
        {state.ranking.length} · Página {page + 1} de {pages} ·{" "}
        {state.championships.final ? "Final" : "Provisional"}
      </p>
    </div>
  );
}
function TVBracket({
  state,
  now,
  startedAt,
}: {
  state: EditionSnapshot;
  now: number;
  startedAt: number;
}) {
  const rounds = state.tournament.rounds;
  const latest = rounds
    .flatMap((r) => r.matches)
    .filter((m) => m.result?.revisionId)
    .sort(
      (a, b) => (b.result?.revisionId ?? 0) - (a.result?.revisionId ?? 0),
    )[0];
  const target =
    state.currentMatch?.roundNumber ??
    state.nextMatch?.roundNumber ??
    latest?.roundNumber ??
    1;
  const round = rounds.find((r) => r.roundNumber === target) ?? rounds[0];
  if (!round) return <p>El cuadro aún no está confirmado.</p>;
  const pages = Math.ceil(round.matches.length / 4),
    page = Math.floor(Math.max(0, now - startedAt) / 10000) % pages;
  const nextRound = rounds.find((r) => r.roundNumber === round.roundNumber + 1);
  const withNext = round.matches.length <= 2 && nextRound?.matches.length === 1;
  function node(m: Match) {
    return (
      <div
        key={m.id}
        className={`tv-match-node ${state.currentMatch?.id === m.id ? "active" : ""}`}
      >
        <p className="tv-ribbon">
          {m.roundNumber === rounds.at(-1)?.roundNumber
            ? "Final"
            : `Ronda ${m.roundNumber}`}{" "}
          · C{m.id}
        </p>
        {[m.a, m.b].map((slot, i) => {
          const p =
            slot.kind === "participant"
              ? person(state, slot.participantId)
              : null;
          return (
            <div key={i === 0 ? "a" : "b"}>
              {p && (
                <BroadcastPortrait value={p.character} name={p.displayName} />
              )}
              <strong>
                {p?.displayName ??
                  (slot.kind === "winner"
                    ? `Ganador C${slot.matchId} · Por definir`
                    : "Por definir")}
              </strong>
              {p?.id === m.result?.winnerId && m.result?.revisionId && (
                <span role="img" aria-label="Avance confirmado">
                  ✓
                </span>
              )}
            </div>
          );
        })}
      </div>
    );
  }
  return (
    <div className={`tv-bracket ${withNext ? "tv-bracket-tree" : ""}`}>
      <div className="tv-bracket-grid">
        {round.matches.slice(page * 4, page * 4 + 4).map(node)}
      </div>
      {withNext && (
        <div className="tv-bracket-next">{nextRound.matches.map(node)}</div>
      )}
      <p className="tv-page">
        Ronda {round.roundNumber} de {rounds.length} · Sección {page + 1} de{" "}
        {pages}
        {state.tournament.byes.length
          ? ` · ${state.tournament.byes.length} pases directos en primera ronda`
          : ""}
      </p>
    </div>
  );
}

function TVAwards({
  state,
  scene,
  now,
  startedAt,
}: {
  state: EditionSnapshot;
  scene: BroadcastScene;
  now: number;
  startedAt: number;
}) {
  const c = state.championships;
  const coinPages = Math.max(1, Math.ceil(c.coinChampionIds.length / 2));
  const coinPage = Math.floor(Math.max(0, now - startedAt) / 8000) % coinPages;
  const coinIds = c.coinChampionIds.slice(coinPage * 2, coinPage * 2 + 2);
  const titles =
    scene === "race_champion"
      ? ["race"]
      : scene === "coin_champion"
        ? ["coins"]
        : ["race", "coins"];
  const dual = titles.length === 2 && c.doubleCrownIds.length === 1;
  if (dual) {
    const p = person(state, c.doubleCrownIds[0]);
    return (
      <div className="tv-double-crown">
        <div>
          <Trophy />
          <Trophy coins />
        </div>
        <h2>Doble Corona</h2>
        {p && (
          <>
            <BroadcastPortrait value={p.character} name={p.displayName} />
            <p
              className="tv-ribbon"
              style={{
                fontSize: p.displayName.length > 40 ? "1.6cqw" : undefined,
              }}
            >
              {p.displayName}
            </p>
          </>
        )}
        <p>Campeonato del Derby · Derby Coins</p>
      </div>
    );
  }
  return (
    <div className="tv-awards">
      {titles.map((title) => (
        <div className="tv-award" key={title}>
          <Trophy coins={title === "coins"} />
          <h2>
            {title === "race"
              ? "Campeonato del Derby"
              : "Campeonato Derby Coins"}
          </h2>
          <div className="tv-champions">
            {(title === "race" ? [c.raceChampionId] : coinIds)
              .map((id) => person(state, id))
              .filter((p) => !!p)
              .map((p) => (
                <div key={p.id}>
                  <BroadcastPortrait value={p.character} name={p.displayName} />
                  <p
                    className="tv-ribbon"
                    style={{
                      fontSize:
                        p.displayName.length > 40 ? "1.6cqw" : undefined,
                    }}
                  >
                    {p.displayName}
                  </p>
                  {title === "coins" && (
                    <b>
                      {amount(
                        state.ranking.find((r) => r.participantId === p.id)
                          ?.wealth ?? "0",
                      )}{" "}
                      DC
                    </b>
                  )}
                </div>
              ))}
          </div>
          {title === "coins" && c.coinChampionIds.length > 2 && (
            <p className="tv-shared-page">
              Campeonato compartido · {coinPage * 2 + 1}–
              {Math.min(coinPage * 2 + 2, c.coinChampionIds.length)} de{" "}
              {c.coinChampionIds.length}
            </p>
          )}
          {title === "coins" && !c.coinChampionIds.length && (
            <p>
              Sin campeón elegible · No hubo pronósticos válidos liquidados.
            </p>
          )}
          {title === "race" && !c.raceChampionId && <p>Aún por definir</p>}
        </div>
      ))}
    </div>
  );
}
export function BroadcastRenderer({
  snapshot,
  stale = false,
  safe = false,
}: {
  snapshot: BroadcastSnapshot;
  stale?: boolean;
  safe?: boolean;
}) {
  const now = useServerNow(snapshot.serverTime);
  const state = snapshot.currentCompetitionState,
    startedAt = Date.parse(snapshot.sceneStartedAt);
  const match = state.tournament.rounds
    .flatMap((r) => r.matches)
    .find((m) => m.id === snapshot.refs.matchId);
  let scene = safe
    ? ("correction" as const)
    : presentationPhase(
        snapshot.scene,
        now - startedAt,
        !!state.championships.raceChampionId,
      );
  if (
    (scene === "countdown" || scene === "racing") &&
    match?.attempt?.status === "active"
  )
    scene = now < Date.parse(match.attempt.startsAt) ? "countdown" : "racing";
  const people = match ? opponents(state, match) : [];
  const winner = match?.result
    ? people.find((p) => p?.id === match.result?.winnerId)
    : null;
  const elapsed = match?.attempt ? now - Date.parse(match.attempt.startsAt) : 0;
  const countdown = match?.attempt
    ? Math.max(1, Math.ceil((Date.parse(match.attempt.startsAt) - now) / 1000))
    : 3;
  const remaining = match?.attempt
    ? Math.max(
        0,
        Math.ceil((Date.parse(match.attempt.deadlineAt) - now) / 1000),
      )
    : 0;
  const raceScenes = [
    "versus",
    "betting_open",
    "betting_closed",
    "countdown",
    "racing",
    "repeat",
    "grand_final",
  ].includes(scene);
  return (
    <div className="broadcast-stage">
      <div className={`broadcast-frame scene-${scene}`} data-scene={scene}>
        <div className="tv-frame-line" aria-hidden="true" />
        <div className="tv-masthead">
          <div>
            <DerbyCrest />
            <span>
              Gran Derby
              <br />
              Navideño
            </span>
          </div>
          <span>Navidad {state.edition.year}</span>
        </div>
        <div className="tv-content">
          {raceScenes && match ? (
            <>
              <p className="tv-ribbon tv-round">
                {scene === "grand_final"
                  ? "Gran final"
                  : `Ronda ${match.roundNumber}`}{" "}
                · C{match.id}
              </p>
              <div
                className={`tv-versus ${["countdown", "racing", "repeat"].includes(scene) ? "with-clock" : ""}`}
              >
                {people.map(
                  (p, i) =>
                    p && (
                      <div
                        className={`tv-opponent tv-opponent-${i}`}
                        key={p.id}
                      >
                        <BroadcastPortrait
                          value={p.character}
                          name={p.displayName}
                        />
                        <div className="tv-nameplate">
                          <h2>{p.displayName}</h2>
                          {p.nickname && <p>«{p.nickname}»</p>}
                        </div>
                        {["betting_open", "betting_closed", "versus"].includes(
                          scene,
                        ) && (
                          <div className="tv-odds">
                            {match.odds ? (
                              <>
                                <strong>
                                  {odds(
                                    i === 0
                                      ? match.odds.multiplierACents
                                      : match.odds.multiplierBCents,
                                  )}
                                </strong>
                                <small>
                                  Probabilidad estimada ·{" "}
                                  {probability(
                                    i === 0
                                      ? match.odds.probabilityA
                                      : match.odds.probabilityB,
                                  )}
                                </small>
                              </>
                            ) : (
                              <small>
                                Sin cuotas oficiales · Ventana no abierta
                              </small>
                            )}
                          </div>
                        )}
                        {scene === "grand_final" && (
                          <div className="tv-journey">
                            {state.runnerStatistics
                              .find((r) => r.participantId === p.id)
                              ?.path.filter((r) => r.won)
                              .map((r) => (
                                <p key={r.matchId}>
                                  C{r.matchId} ·{" "}
                                  {person(state, r.opponentId)?.displayName} ✓
                                </p>
                              ))}
                            {state.tournament.byes.some(
                              (b) => b.participantId === p.id,
                            ) && <p>Pase directo · Primera ronda</p>}
                          </div>
                        )}
                      </div>
                    ),
                )}
                <div className="tv-center">
                  {scene === "countdown" ? (
                    <>
                      <span>Cuenta atrás</span>
                      <strong className="tv-timer">{countdown}</strong>
                    </>
                  ) : scene === "racing" ? (
                    <>
                      <span>
                        {elapsed < 800
                          ? "Salida oficial"
                          : remaining === 0
                            ? "Tiempo agotado"
                            : "Tiempo restante"}
                      </span>
                      <strong
                        className={`tv-timer ${elapsed < 800 ? "tv-start-signal" : ""}`}
                      >
                        {elapsed < 800
                          ? "¡ARRANCAN!"
                          : `${Math.floor(remaining / 60)
                              .toString()
                              .padStart(
                                2,
                                "0",
                              )}:${(remaining % 60).toString().padStart(2, "0")}`}
                      </strong>
                    </>
                  ) : scene === "repeat" ? (
                    <>
                      <strong className="tv-repeat-symbol">↻</strong>
                      <h2>
                        La carrera
                        <br />
                        se repite
                      </h2>
                    </>
                  ) : scene === "grand_final" ? (
                    <Trophy />
                  ) : (
                    <strong className="tv-vs">VS</strong>
                  )}
                </div>
              </div>
              <div className="tv-race-status">
                <p className="tv-ribbon">
                  {scene === "racing"
                    ? remaining === 0
                      ? "Esperando resolución del organizador"
                      : "Carrera en curso"
                    : scene === "countdown"
                      ? "3 → 2 → 1 → ¡ARRANCAN!"
                      : scene === "repeat"
                        ? "Apuestas cerradas"
                        : sceneLabels[scene]}
                </p>
                <p>
                  {scene === "racing"
                    ? "Resultado pendiente de confirmación"
                    : scene === "repeat"
                      ? "Esperando nuevo intento"
                      : scene === "betting_open"
                        ? "Cuotas fijadas al abrir"
                        : scene === "betting_closed"
                          ? "Preparando la salida"
                          : scene === "versus"
                            ? "La carrera se decide en la mesa"
                            : ""}
                </p>
              </div>
            </>
          ) : scene === "victory" && winner ? (
            <div className="tv-victory">
              <BroadcastPortrait
                value={winner.character}
                name={winner.displayName}
              />
              <div>
                <p className="tv-ribbon">Resultado confirmado</p>
                <h2>
                  ¡Victoria,
                  <br />
                  {winner.displayName}!
                </h2>
                <p>
                  {state.championships.raceChampionId === winner.id
                    ? "Campeón del Derby"
                    : match &&
                        state.tournament.rounds.at(-1)?.roundNumber ===
                          match.roundNumber + 1
                      ? "Avanza a la final"
                      : "Avanza a la siguiente ronda"}
                </p>
              </div>
              <div className="tv-confetti" aria-hidden="true">
                ✦ · ✧ · ✦ · ✧
              </div>
            </div>
          ) : scene === "bracket" ? (
            <>
              <h2 className="tv-title">Camino a la final</h2>
              <TVBracket state={state} now={now} startedAt={startedAt} />
            </>
          ) : scene === "leaderboard" ? (
            <>
              <h2 className="tv-title">Clasificación DC</h2>
              <TVLeaderboard
                state={state}
                match={match}
                now={now}
                startedAt={
                  startedAt + (snapshot.scene === "victory" ? 4000 : 0)
                }
              />
            </>
          ) : ["awards", "race_champion", "coin_champion"].includes(scene) ? (
            <>
              <h2 className="tv-title">{sceneLabels[scene]}</h2>
              <TVAwards
                state={state}
                scene={scene}
                now={now}
                startedAt={
                  startedAt + (snapshot.scene === "victory" ? 7800 : 0)
                }
              />
              <p className="tv-page">
                {state.championships.final
                  ? "Resultados finales"
                  : "Resultados provisionales · Cierre pendiente"}
              </p>
            </>
          ) : scene === "closing" ? (
            <>
              <h2 className="tv-title tv-closing-title">
                ¡Gracias por
                <br />
                correr juntos!
              </h2>
              <TVAwards
                state={state}
                scene="awards"
                now={now}
                startedAt={startedAt}
              />
            </>
          ) : (
            <div className="tv-welcome">
              <DerbyCrest />
              <h2>
                {scene === "welcome"
                  ? "Gran Derby Navideño"
                  : sceneLabels[scene]}
              </h2>
              <p>
                {scene === "welcome"
                  ? state.edition.title
                  : scene === "correction"
                    ? "La presentación anterior se ha detenido."
                    : "Esperando al organizador"}
              </p>
              <p className="tv-ribbon">
                {scene === "welcome"
                  ? "La gloria está a un rollo de distancia"
                  : scene === "correction"
                    ? "Esperando confirmación oficial"
                    : "En breve"}
              </p>
              <div className="tv-track" aria-hidden="true" />
            </div>
          )}
        </div>
        <div className={`tv-live ${stale ? "tv-stale" : ""}`} role="status">
          {stale ? "Reconectando… · Mostrando el último estado" : "● En vivo"}
        </div>
      </div>
    </div>
  );
}
