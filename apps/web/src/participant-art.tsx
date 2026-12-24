export type ParticipantIconName =
  | "tournament"
  | "predict"
  | "balance"
  | "leaderboard"
  | "profile"
  | "image"
  | "trash"
  | "tag"
  | "save"
  | "route"
  | "trophy";

export function ParticipantIcon({ name }: { name: ParticipantIconName }) {
  return (
    <svg
      viewBox="0 0 32 32"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {name === "tournament" ? (
        <path d="m11 5 3 4 5-3 5 8 1 13H7l2-6 8-3-3-4-5 3-4-3 6-8V3m3 9h.1M8 27h19" />
      ) : name === "predict" ? (
        <>
          <rect x="6" y="4" width="20" height="24" rx="1" />
          <path d="M8 9h16M8 14h16M8 19h16M8 24h16" />
        </>
      ) : name === "balance" ? (
        <>
          <circle cx="16" cy="16" r="12" />
          <circle cx="16" cy="16" r="8.5" />
        </>
      ) : name === "leaderboard" ? (
        <>
          <rect x="5" y="5" width="22" height="23" rx="1" />
          <path d="M10 8v17m6-17v17m6-17v17" />
        </>
      ) : name === "profile" ? (
        <>
          <circle cx="16" cy="9" r="5" />
          <path d="M5 28v-3a11 11 0 0 1 22 0v3z" />
        </>
      ) : name === "image" ? (
        <>
          <rect x="4" y="4" width="24" height="24" rx="2" />
          <circle cx="11" cy="11" r="2" />
          <path d="m6 24 7-8 5 5 4-6 4 6" />
        </>
      ) : name === "trash" ? (
        <path d="M5 8h22M12 8V4h8v4M8 8l1 20h14l1-20" />
      ) : name === "tag" ? (
        <>
          <path d="m4 16 13-13h11v11L15 27Z" />
          <circle cx="23" cy="8" r="1.5" />
        </>
      ) : name === "save" ? (
        <path d="M5 3h18l5 5v21H4V3ZM10 3v9h12V3M10 29V18h13v11" />
      ) : name === "route" ? (
        <>
          <circle cx="5" cy="25" r="3" />
          <circle cx="26" cy="6" r="3" />
          <path d="M8 24c15 0-3-14 11-14h4" />
        </>
      ) : (
        <path d="M10 4h12v9a6 6 0 0 1-12 0zM10 7H4v4a7 7 0 0 0 8 7m10-11h6v4a7 7 0 0 1-8 7M16 19v7m-6 3h12l-3-3h-6z" />
      )}
    </svg>
  );
}

export function PineOrnament() {
  return (
    <svg
      className="participant-pine"
      viewBox="0 0 200 120"
      fill="none"
      aria-hidden="true"
    >
      <g stroke="#ad9652" strokeWidth="1.5">
        <path d="M204-10 32 40M191-10l-66 97M210 14l-36 102" />
        {Array.from({ length: 13 }, (_, i) => i).map((i) => (
          <g key={i} stroke={i % 2 ? "#758653" : "#496d43"}>
            <path d={`M${45 + i * 12} ${36 - i * 3.4}l-27-19m27 19-15 14`} />
            <path d={`M${135 + i * 4.7} ${72 - i * 6}l-20-8m20 8 17 3`} />
            <path d={`M${179 + i * 2.3} ${83 - i * 5.7}l-15-7m15 7 13 8`} />
          </g>
        ))}
      </g>
      <g fill="#a63b36" stroke="#bc5142" strokeWidth="1">
        <circle cx="160" cy="29" r="7" />
        <circle cx="176" cy="20" r="6" />
        <circle cx="177" cy="42" r="7" />
        <circle cx="150" cy="57" r="6" />
        <circle cx="162" cy="73" r="6" />
        <circle cx="190" cy="51" r="6" />
      </g>
      <g fill="#eaa08a" opacity=".6">
        <circle cx="158" cy="27" r="2" />
        <circle cx="174" cy="18" r="2" />
        <circle cx="175" cy="40" r="2" />
      </g>
    </svg>
  );
}

export function GoldTrophy() {
  return (
    <svg
      className="participant-gold-trophy"
      viewBox="0 0 100 112"
      fill="none"
      aria-hidden="true"
    >
      <TrophyArtwork />
    </svg>
  );
}

function TrophyArtwork() {
  return (
    <>
      <g stroke="#d9ae58" strokeWidth="1.5">
        <path d="M50 1v13M25 6l5 13M6 22l13 9M94 22l-13 9M75 6l-5 13M1 45l16 3M99 45l-16 3" />
      </g>
      <path
        d="M30 36H17c0 24 12 30 23 30m30-30h13c0 24-12 30-23 30"
        stroke="#aa7e2e"
        strokeWidth="4"
      />
      <path
        d="M27 30h46l-4 27c-2 13-10 20-19 22-9-2-17-9-19-22z"
        fill="#c49331"
        stroke="#a87d28"
        strokeWidth="1.5"
      />
      <path d="M31 33h15l-1 37c-6-3-10-9-11-18z" fill="#e4bb5d" />
      <path d="M64 33h5l-3 23c-1 7-4 12-9 16 4-11 6-23 7-39" fill="#b28124" />
      <path d="M46 77h8v16l10 6H36l10-6z" fill="#bb8d30" />
      <path d="M32 99h36v9H32z" fill="#a87d28" />
      <path d="M35 100h30v3H35z" fill="#dfb65d" />
    </>
  );
}

function LandscapePine({
  x,
  y,
  scale = 1,
}: {
  x: number;
  y: number;
  scale?: number;
}) {
  return (
    <g transform={`translate(${x} ${y}) scale(${scale})`}>
      <path d="M-3 64h6v15h-6z" fill="#6b7857" />
      <path d="M0 0-11 23h6L-17 46h8L-24 73h48L9 46h8L5 23h6z" fill="#6b8c68" />
      <path d="M0 0v73h24L9 46h8L5 23h6z" fill="#4f7654" />
      <path
        d="M0 0-11 23h6L-17 46h8L-24 73h7L0 46z"
        fill="#87a47b"
        opacity=".65"
      />
    </g>
  );
}

/** One coordinate system keeps the cup, pines and snow in proportion at every width. */
export function TournamentLandscape() {
  return (
    <svg
      className="participant-intro-landscape"
      viewBox="0 0 360 240"
      preserveAspectRatio="xMaxYMax meet"
      fill="none"
      aria-hidden="true"
    >
      <LandscapePine x={174} y={123} scale={0.6} />
      <LandscapePine x={190} y={94} scale={0.9} />
      <LandscapePine x={330} y={62} scale={1.1} />
      <LandscapePine x={354} y={108} scale={0.7} />
      <path
        d="M0 223c88-3 140-29 194-74 34-28 60-45 90-44 33 1 53 26 76 42v93H0z"
        fill="#eee5ce"
      />
      <path
        d="m224 137 42-30-19 26 22-12-6 16 27-25-12 31 29-16-19 33z"
        fill="#e1d1ac"
        opacity=".5"
      />
      <path
        d="M0 230c90-1 153-35 208-53 54-18 75-43 109-32 18 6 32 17 43 23v72H0z"
        fill="#faf5e7"
      />
      <path
        d="M0 240c116-1 176-17 235-39 54-20 92-23 125-7v46z"
        fill="#fffcf5"
      />
      <g transform="translate(242 8) scale(.9)">
        <TrophyArtwork />
      </g>
    </svg>
  );
}

/** Keep the corner pines proportional independently of their container's width. */
export function CornerLandscape() {
  return (
    <div className="participant-corner-landscape" aria-hidden="true">
      <svg
        className="participant-corner-pines is-left"
        viewBox="0 0 120 120"
        preserveAspectRatio="xMidYMax meet"
        fill="none"
        aria-hidden="true"
      >
        <LandscapePine x={34} y={18} scale={0.95} />
        <LandscapePine x={86} y={47} scale={0.6} />
      </svg>
      <svg
        className="participant-corner-pines is-right"
        viewBox="0 0 120 120"
        preserveAspectRatio="xMidYMax meet"
        fill="none"
        aria-hidden="true"
      >
        <LandscapePine x={34} y={47} scale={0.6} />
        <LandscapePine x={86} y={18} scale={0.95} />
      </svg>
      {/* Only the continuous snowfield stretches; the trees have their own viewBoxes. */}
      <svg
        className="participant-corner-snow"
        viewBox="0 0 600 48"
        preserveAspectRatio="none"
        fill="none"
        aria-hidden="true"
      >
        <path d="M0 29C90 3 147 40 235 28S427 7 600 29v19H0z" fill="#e5e5d1" />
        <path d="M0 39C107 49 198 8 284 22s183 29 316 6v20H0z" fill="#f4efdf" />
        <path d="M0 44c110-16 164 15 275 0s196-16 325-5v9H0z" fill="#fffcf5" />
      </svg>
    </div>
  );
}

export function WinterScene({ trophy = false }: { trophy?: boolean }) {
  return (
    <div
      className={`participant-winter${trophy ? " with-trophy" : ""}`}
      aria-hidden="true"
    >
      <svg
        viewBox="0 0 600 130"
        preserveAspectRatio="none"
        fill="none"
        aria-hidden="true"
      >
        <g fill="#739376">
          <path d="m37 20-13 24h6L17 67h8L9 94h56L49 67h8L44 44h6z" />
          <path d="m76 49-10 19h5L60 87h6l-12 23h43L85 87h6L81 68h5z" />
          <path d="m555 12-14 26h7l-15 26h8l-17 30h62l-19-30h9l-15-26h7z" />
          <path d="m518 48-10 18h5l-11 20h6l-13 24h46l-13-24h6l-11-20h5z" />
        </g>
        <path
          d="M0 101C105 37 177 136 279 94S452 76 600 91v39H0z"
          fill="#e5e5d1"
        />
        <path
          d="M0 108c130 45 197-63 313-17s181-32 287 4v35H0z"
          fill="#f4efdf"
        />
        <path
          d="M0 116c108-44 175 35 289 7s207-31 311-9v16H0z"
          fill="#fffcf5"
        />
      </svg>
      {trophy && <GoldTrophy />}
    </div>
  );
}
