import { ParticipantPhoto } from "./participant-photo.js";
import type { Photo } from "@derby/contracts/auth";
import type { z } from "zod";
export function BroadcastPortrait({
  photo,
  name,
}: {
  photo: z.infer<typeof Photo> | null;
  name: string;
}) {
  return <ParticipantPhoto className="tv-portrait" photo={photo} name={name} />;
}
export function DerbyCrest() {
  return (
    <svg
      className="derby-crest"
      viewBox="0 0 150 135"
      role="img"
      aria-label="Gran Derby Navideño"
    >
      <title>Escudo del Derby</title>
      <g fill="none" stroke="currentColor" strokeWidth="3">
        <path d="M60 119Q14 104 19 52M90 119Q136 104 131 52" />
        {[0, 1, 2, 3, 4, 5].map((i) => (
          <g key={i} transform={`rotate(${i * 13} 75 100)`}>
            <ellipse
              cx="25"
              cy="82"
              rx="5"
              ry="11"
              fill="currentColor"
              stroke="none"
            />
          </g>
        ))}
        {[0, 1, 2, 3, 4, 5].map((i) => (
          <g key={i} transform={`rotate(${-i * 13} 75 100)`}>
            <ellipse
              cx="125"
              cy="82"
              rx="5"
              ry="11"
              fill="currentColor"
              stroke="none"
            />
          </g>
        ))}
        <path
          d="M40 46L46 20 61 31 75 12 89 31 104 20 110 46Z"
          fill="currentColor"
          stroke="none"
        />
        <path d="M45 58H106V84Q100 105 75 115Q50 105 45 84Z" />
        <path
          d="M56 91L66 74 65 62 81 60 95 75 87 77 81 71 78 85 91 98 79 98 71 90 62 99Z"
          fill="currentColor"
          stroke="none"
        />
      </g>
    </svg>
  );
}
export function Trophy({ coins = false }: { coins?: boolean }) {
  return (
    <svg
      className="tv-trophy"
      viewBox="0 0 120 120"
      role="img"
      aria-label={
        coins ? "Trofeo del campeonato por saldo" : "Trofeo del Derby"
      }
    >
      <title>{coins ? "Campeonato por saldo" : "Campeonato de carreras"}</title>
      {coins ? (
        <g fill="#d4af67" stroke="#86612e" strokeWidth="2">
          {[0, 1, 2].map((i) => (
            <g key={i} transform={`translate(${i * 25} ${-i * 12})`}>
              <path d="M15 60V90Q35 105 55 90V60Z" />
              <ellipse cx="35" cy="60" rx="20" ry="9" />
              <path d="M16 70Q35 82 54 70M16 80Q35 92 54 80" fill="none" />
            </g>
          ))}
        </g>
      ) : (
        <g fill="#d4af67" stroke="#86612e" strokeWidth="3">
          <path d="M30 20H90L85 60Q80 77 60 78Q40 77 35 60Z" />
          <path
            d="M30 27H15Q11 59 36 60M90 27H105Q109 59 84 60M60 78V100M40 106H80"
            fill="none"
            stroke="#d4af67"
            strokeWidth="8"
          />
          <path
            d="M49 53L55 36 70 39 78 51 68 50 63 61Z"
            fill="#f5ebd7"
            stroke="none"
          />
        </g>
      )}
    </svg>
  );
}
