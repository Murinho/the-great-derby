import type {
  BettorStatistics,
  EditionSnapshot,
} from "@derby/contracts/tournament";
import type { z } from "zod";
import { ParticipantPhoto } from "./participant-photo.js";
import { GoldTrophy } from "./participant-art.js";
import { StatisticIcon } from "./participant-statistic-icon.js";
import "./recovery.css";
import "./participant-classification.css";

const coins = (value: string) => BigInt(value).toLocaleString("es-MX");
export function StatisticsSummary({
  statistics: s,
}: {
  statistics: z.infer<typeof BettorStatistics>;
}) {
  const profit = BigInt(s.netProfit);
  const tiles = [
    {
      icon: "target",
      label: "Aciertos",
      value: `${s.won}/${s.won + s.lost} · ${s.accuracy === null ? "Sin datos" : `${s.accuracy}%`}`,
    },
    {
      icon: "coins",
      label: "Beneficio neto",
      value: `${profit > 0n ? "+" : ""}${coins(s.netProfit)} DC`,
      tone: profit > 0n ? "positive" : profit < 0n ? "negative" : "neutral",
    },
    {
      icon: "streak",
      label: "Racha actual / máxima",
      value: `${s.currentStreak} / ${s.maxStreak}`,
    },
    {
      icon: "chart",
      label: "Retorno de Inversión",
      value: s.roi === null ? "Sin datos" : `${s.roi}%`,
    },
    {
      icon: "coins",
      label: "Importe válido liquidado",
      value: `${coins(s.settledStake)} DC`,
    },
    {
      icon: "rise",
      label: "Mayor ascenso / remontada",
      value: `${s.largestRise} / ${s.largestRecovery} puestos`,
    },
  ] as const;
  return (
    <section
      className="statistics-summary participant-statistics"
      aria-labelledby="personal-statistics-title"
    >
      <h3 id="personal-statistics-title">
        <StatisticIcon name="chart" />
        Mis estadísticas
      </h3>
      <dl className="participant-statistics-grid">
        {tiles.map((tile) => (
          <div className="participant-statistic" key={tile.label}>
            <StatisticIcon name={tile.icon} />
            <dt>{tile.label}</dt>
            <dd
              className={"tone" in tile ? `statistic-${tile.tone}` : undefined}
            >
              {tile.value}
            </dd>
          </div>
        ))}
      </dl>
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
  participantView = false,
}: {
  state: EditionSnapshot;
  ownId?: number;
  participantView?: boolean;
}) {
  const own = state.leaderboard.find((r) => r.participantId === ownId);
  const status = state.championships.final
    ? "Final · Edición cerrada"
    : "Provisional · Puede corregirse";
  return (
    <>
      <section
        className={`leaderboard${participantView ? " participant-leaderboard" : ""}`}
        aria-label="Clasificación"
      >
        {!participantView && (
          <>
            <h2>Clasificación</h2>
            <p className="status-chip">{status}</p>
          </>
        )}
        {(own || participantView) && (
          <p className="own-position">
            {participantView && <GoldTrophy />}
            <span>
              {own ? (
                <>
                  Tu posición: {own.rank} · {own.displayName}
                </>
              ) : (
                "Tu posición: no disponible"
              )}
            </span>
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
                    <td>
                      {participantView ? (
                        <span
                          className={`participant-rank rank-${r.rank <= 3 ? r.rank : "other"}`}
                        >
                          {r.rank}
                        </span>
                      ) : (
                        r.rank
                      )}
                    </td>
                    <td>
                      <div className="rank-identity">
                        {participantView ? (
                          <span
                            className="participant-rank-avatar"
                            aria-hidden="true"
                          >
                            <ParticipantPhoto
                              photo={p?.photo}
                              name={p?.displayName}
                            />
                          </span>
                        ) : (
                          p && (
                            <ParticipantPhoto
                              photo={p.photo}
                              name={p.displayName}
                            />
                          )
                        )}
                        <span>
                          <strong>{r.displayName}</strong>
                        </span>
                      </div>
                    </td>
                    <td className="exact-coins">{coins(r.wealth)}</td>
                    <td
                      aria-label={`Cambio de posición: ${r.delta > 0 ? "+" : ""}${r.delta}`}
                    >
                      {participantView ? (
                        <span
                          className={`participant-rank-change change-${r.delta > 0 ? "positive" : r.delta < 0 ? "negative" : "neutral"}`}
                        >
                          {r.delta > 0 ? "+" : ""}
                          {r.delta}
                          <span aria-hidden="true">
                            {r.delta > 0 ? " ▲" : r.delta < 0 ? " ▼" : " —"}
                          </span>
                        </span>
                      ) : (
                        <>
                          {r.delta > 0 ? "+" : ""}
                          {r.delta}
                        </>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
        <p className={participantView ? "participant-ranking-note" : undefined}>
          {participantView && (
            <span className="participant-info-icon" aria-hidden="true">
              i
            </span>
          )}
          <span>
            Los empates comparten posición. Total = disponible + reservado.
          </span>
        </p>
        {participantView && (
          <p className="participant-ranking-status">{status}</p>
        )}
        {!participantView && own && (
          <StatisticsSummary statistics={own.statistics} />
        )}
      </section>
      {participantView && own && (
        <StatisticsSummary statistics={own.statistics} />
      )}
    </>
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
          <ParticipantPhoto photo={p.photo} name={p.displayName} />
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
