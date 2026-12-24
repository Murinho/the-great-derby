import type { EditionSnapshot } from "@derby/contracts/tournament";
import { ParticipantPhoto } from "./participant-photo.js";
import { rosterRating } from "./lib/roster-rating.js";
import { ParticipantIcon } from "./participant-art.js";
import "./participant-roster.css";

export function ParticipantRoster({
  participants,
  participantId,
}: {
  participants: EditionSnapshot["participants"];
  participantId: number | null;
}) {
  return (
    <section className="participant-roster" aria-label="Participantes">
      <div className="participant-roster-heading">
        <h3>Participantes</h3>
        <span className="participant-roster-count">
          <ParticipantIcon name="profile" />
          {participants.length}
        </span>
      </div>
      {/* Safari needs an explicit role for lists styled without markers. */}
      {/* biome-ignore lint/a11y/noRedundantRoles: preserve list semantics in VoiceOver */}
      <ul className="participant-roster-list" role="list">
        {participants.map((p) => {
          const own = p.id === participantId;
          const nickname = p.nickname?.trim();
          const roles = [p.canRace && "Corredor", p.canBet && "Pronosticador"]
            .filter(Boolean)
            .join(" · ");
          return (
            <li
              key={p.id}
              className={`participant-roster-card${own ? " is-own" : ""}`}
            >
              <span className="participant-roster-avatar" aria-hidden="true">
                <ParticipantPhoto photo={p.photo} name={p.displayName} />
              </span>
              <div className="participant-roster-details">
                <div className="participant-roster-name">
                  <strong>{p.displayName}</strong>
                  {own && <span className="participant-roster-own">Tú</span>}
                </div>
                {nickname && nickname !== p.displayName.trim() && (
                  <p className="participant-roster-secondary">{nickname}</p>
                )}
                {roles && <p className="participant-roster-roles">{roles}</p>}
              </div>
              <div className="participant-roster-rating">
                <span>Habilidad</span>
                <strong>{rosterRating(p.rating)}</strong>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
