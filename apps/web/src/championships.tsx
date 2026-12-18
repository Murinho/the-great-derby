import type {
  BettorStatistics,
  EditionSnapshot,
} from "@derby/contracts/tournament";
import type { z } from "zod";
import { CharacterPreview } from "./character.js";
import "./recovery.css";

const coins = (value: string) => BigInt(value).toLocaleString("es-MX");
export function StatisticsSummary({
  statistics: s,
}: {
  statistics: z.infer<typeof BettorStatistics>;
}) {
  return (
    <section className="panel statistics-summary">
      <h3>Mis estadísticas</h3>
      <div className="champion-grid">
        <p>
          Aciertos
          <strong>
            {s.won}/{s.won + s.lost} ·{" "}
            {s.accuracy === null ? "Sin datos" : `${s.accuracy}%`}
          </strong>
        </p>
        <p>
          Beneficio neto
          <strong>
            {BigInt(s.netProfit) > 0n ? "+" : ""}
            {coins(s.netProfit)} DC
          </strong>
        </p>
      </div>
      <details>
        <summary>Ver detalles de mis pronósticos</summary>
        <dl className="rules">
          <dt>Racha actual / máxima</dt>
          <dd>
            {s.currentStreak} / {s.maxStreak}
          </dd>
          <dt>Importe válido liquidado</dt>
          <dd>{coins(s.settledStake)} DC</dd>
          <dt>ROI</dt>
          <dd>{s.roi === null ? "Sin datos" : `${s.roi}%`}</dd>
          <dt>Mayor ascenso / remontada</dt>
          <dd>
            {s.largestRise} / {s.largestRecovery} puestos
          </dd>
        </dl>
      </details>
      <small>
        Anulaciones, retiros y efectos revertidos excluidos. Abstenerse conserva
        la racha.
      </small>
    </section>
  );
}
export function Leaderboard({
  state,
  ownId,
}: {
  state: EditionSnapshot;
  ownId?: number;
}) {
  const own = state.leaderboard.find((r) => r.participantId === ownId);
  return (
    <section className="leaderboard">
      <h2>Clasificación</h2>
      <p className="status-chip">
        {state.championships.final
          ? "Final · Edición cerrada"
          : "Provisional · Puede corregirse"}
      </p>
      {own && (
        <p className="own-position">
          Tu posición: {own.rank} · {own.displayName}
        </p>
      )}
      {!state.leaderboard.length ? (
        <p>La clasificación estará disponible al iniciar la edición.</p>
      ) : (
        <table
          className="leaderboard-rows"
          aria-label="Clasificación por patrimonio"
        >
          <thead>
            <tr>
              <th scope="col">#</th>
              <th scope="col">Participante</th>
              <th scope="col">Total DC</th>
              <th scope="col" aria-label="Cambio de posición">
                Δ
              </th>
            </tr>
          </thead>
          <tbody>
            {state.leaderboard.map((r) => {
              const p = state.participants.find(
                (p) => p.id === r.participantId,
              );
              return (
                <tr
                  className={r.participantId === ownId ? "own-row" : ""}
                  key={r.participantId}
                >
                  <td>{r.rank}</td>
                  <td>
                    <div className="rank-identity">
                      {p && <CharacterPreview value={p.character} />}
                      <span>
                        <strong>{r.displayName}</strong>
                        {!r.championshipEligible && (
                          <small>
                            Sin pronósticos válidos · Sin título financiero
                          </small>
                        )}
                      </span>
                    </div>
                  </td>
                  <td className="exact-coins">{coins(r.wealth)}</td>
                  <td
                    aria-label={`Cambio de posición: ${r.delta > 0 ? "+" : ""}${r.delta}`}
                  >
                    {r.delta > 0 ? "+" : ""}
                    {r.delta}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      <p>Los empates comparten posición. Total = disponible + reservado.</p>
      {own && <StatisticsSummary statistics={own.statistics} />}
      <details className="panel">
        <summary>Trayectorias y estadísticas de corredores</summary>
        {state.runnerStatistics.map((r) => (
          <article key={r.participantId}>
            <h3>
              {
                state.participants.find((p) => p.id === r.participantId)
                  ?.displayName
              }
            </h3>
            <p>
              Victorias / derrotas físicas: {r.physicalWins} /{" "}
              {r.physicalLosses} · Intentos: {r.attempts}
            </p>
            <p>
              Pases directos: {r.byes} · Retiros a favor / en contra:{" "}
              {r.forfeitsWon} / {r.forfeitsLost}
            </p>
            <p>
              Elo inicial: {r.initialElo} · {r.finalElo ? "Final" : "Actual"}:{" "}
              {r.finalElo ?? r.currentElo}
            </p>
            <p>
              Tiempo físico fiable:{" "}
              {r.fastestFinishMs === null
                ? "Sin datos"
                : `${r.fastestFinishMs} ms`}
            </p>
            <ol>
              {r.path.map((m) => (
                <li key={m.matchId}>
                  C{m.matchId} ·{" "}
                  {
                    state.participants.find((p) => p.id === m.opponentId)
                      ?.displayName
                  }{" "}
                  · {m.kind === "forfeit" ? "Retiro" : "Carrera física"} ·{" "}
                  {m.won ? "Victoria" : "Derrota"}
                </li>
              ))}
            </ol>
          </article>
        ))}
      </details>
    </section>
  );
}
function Trophy({ coin }: { coin: boolean }) {
  return (
    <svg
      className="champion-trophy"
      viewBox="0 0 100 90"
      role="img"
      aria-label={
        coin ? "Trofeo de monedas y laurel" : "Trofeo del Derby y laurel"
      }
    >
      <path
        d="M20 15 Q2 20 18 48 L28 51 M80 15 Q98 20 82 48 L72 51 M28 12 H72 V37 Q72 58 50 63 Q28 58 28 37 Z M50 63 V76 M33 80 H67"
        fill="none"
        stroke="currentColor"
        strokeWidth="5"
      />
      <text x="50" y="44" textAnchor="middle" fontSize="30" fill="currentColor">
        {coin ? "◉" : "♞"}
      </text>
      <path
        d="M10 60 L19 69 L15 52 M90 60 L81 69 L85 52"
        fill="none"
        stroke="currentColor"
        strokeWidth="4"
      />
    </svg>
  );
}
export function Champions({ state }: { state: EditionSnapshot }) {
  const c = state.championships;
  function people(ids: number[]) {
    return ids.map((id) => {
      const p = state.participants.find((p) => p.id === id);
      return p ? (
        <div className="champion-person" key={id}>
          <CharacterPreview value={p.character} />
          <h3>{p.displayName}</h3>
        </div>
      ) : null;
    });
  }
  return (
    <section className="champions">
      <h2>Los campeones</h2>
      <p className="status-chip">
        {c.final
          ? "Resultado definitivo"
          : "Provisional · Corregible hasta el cierre"}
      </p>
      <div className="champion-grid">
        <article className="champion-card">
          <Trophy coin={false} />
          <h3>Campeón del Derby</h3>
          {c.raceChampionId ? (
            people([c.raceChampionId])
          ) : (
            <p>Pendiente de la final</p>
          )}
          <p>Ganador de la final</p>
          {c.raceRunnerUpId && (
            <p>
              Subcampeón:{" "}
              {
                state.participants.find((p) => p.id === c.raceRunnerUpId)
                  ?.displayName
              }
            </p>
          )}
        </article>
        <article className="champion-card">
          <Trophy coin={true} />
          <h3>
            {c.coinChampionIds.length > 1
              ? "Maestros del Derby · Título compartido"
              : "Maestro del Derby"}
          </h3>
          {people(c.coinChampionIds)}
          {!c.coinChampionIds.length ? (
            <p>
              Sin campeón financiero: no hay pronósticos válidos liquidados.
            </p>
          ) : (
            <p>
              {coins(
                state.leaderboard.find(
                  (r) => r.participantId === c.coinChampionIds[0],
                )?.wealth ?? "0",
              )}{" "}
              DC · Mayor saldo elegible
            </p>
          )}
        </article>
      </div>
      {!!c.doubleCrownIds.length && (
        <p className="double-crown">
          ♞ ◉ Doble Corona ·{" "}
          {c.doubleCrownIds
            .map(
              (id) => state.participants.find((p) => p.id === id)?.displayName,
            )
            .join(", ")}
        </p>
      )}
    </section>
  );
}
