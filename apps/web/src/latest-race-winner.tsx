import type { EditionSnapshot } from "@derby/contracts/tournament";
import { ParticipantPhoto } from "./participant-photo.js";
import { latestFinalizedRace, winnerPresentation } from "./lib/race-result.js";

export function LatestRaceWinner({ state }: { state: EditionSnapshot }) {
  const match = latestFinalizedRace(state);
  return match ? <WinnerCard match={match} /> : null;
}

export function WinnerCard({
  match,
}: {
  match: NonNullable<EditionSnapshot["currentMatch"]>;
}) {
  const presentation = winnerPresentation(match);
  if (!presentation) return null;
  const { winner, eloRating } = presentation;
  return (
    <article
      className="panel race-result official latest-winner"
      aria-label="Último ganador"
    >
      <span className="latest-winner-avatar">
        <ParticipantPhoto photo={winner.photo} name={winner.displayName} />
      </span>
      <div className="latest-winner-body">
        <div className="latest-winner-identity">
          <p className="latest-winner-label">Último ganador</p>
          <h3 className="latest-winner-name">{winner.displayName}</h3>
        </div>
        <p className="latest-winner-elo">
          <span className="latest-winner-elo-rating">
            {eloRating} Habilidad
          </span>
        </p>
      </div>
    </article>
  );
}
