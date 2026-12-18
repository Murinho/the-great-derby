import { Character, DEFAULT_CHARACTER } from "@derby/contracts/auth";

/** Catalog-driven portrait for distance viewing. Uses the same versioned layers
 * and fallback as CharacterPreview; no remote photos or invented identity. */
export function BroadcastPortrait({
  value,
  name,
}: {
  value: unknown;
  name: string;
}) {
  const parsed = Character.safeParse(value),
    c = parsed.success ? parsed.data : DEFAULT_CHARACTER;
  const skin = c.skin === "deep" ? "#8e5c43" : "#e6b18c";
  const uniform = c.uniform === "green" ? "#245848" : "#8e2d38";
  const hair = c.hairColor === "black" ? "#222524" : "#66412c";
  return (
    <svg
      className="tv-portrait"
      role="img"
      aria-label={`Personaje de ${name}`}
      viewBox="0 0 320 370"
    >
      <title>{name} · Jinete del catálogo 1</title>
      <path
        d="M45 370Q38 270 90 249L139 231H187L238 248Q288 265 282 370Z"
        fill={uniform}
        stroke="#d4af67"
        strokeWidth="2"
      />
      <path d="M104 258L159 350 210 258 187 240H139Z" fill="#efe0ba" />
      <path
        d="M141 201V249Q161 268 183 247V196"
        fill={skin}
        stroke="#82563d"
        strokeWidth="2"
      />
      {c.hair === "short" && (
        <path
          d="M88 109Q70 126 88 177L78 239Q115 269 141 220H190Q239 251 241 223L218 164Q245 90 191 68Z"
          fill={hair}
          stroke="#d4af67"
          strokeWidth="1"
        />
      )}
      <ellipse cx="102" cy="157" rx="12" ry="19" fill={skin} />
      <ellipse cx="215" cy="157" rx="12" ry="19" fill={skin} />
      <path
        d="M101 107Q153 61 213 106L212 173Q208 219 164 231Q118 217 104 174Z"
        fill={skin}
        stroke="#82563d"
        strokeWidth="2"
      />
      <path
        d="M109 139Q124 130 139 138M176 138Q190 129 204 139"
        fill="none"
        stroke={hair}
        strokeWidth="5"
        strokeLinecap="round"
      />
      <path
        d="M111 150Q124 141 138 151M178 151Q190 141 202 151"
        fill="none"
        stroke="#3d3026"
        strokeWidth="3"
      />
      <ellipse cx="126" cy="151" rx="4" ry="6" fill="#302d23" />
      <ellipse cx="188" cy="151" rx="4" ry="6" fill="#302d23" />
      <path
        d="M156 150L150 177 165 179M141 197Q159 207 180 194"
        fill="none"
        stroke="#925e45"
        strokeWidth="3"
        strokeLinecap="round"
      />
      {c.hair === "short" && (
        <path
          d="M99 133Q103 89 155 89L213 102 215 133Q188 122 177 102Q138 128 99 133Z"
          fill={hair}
        />
      )}
      {c.hat === "helmet" && (
        <g fill={uniform} stroke="#d4af67" strokeWidth="2">
          <path d="M86 112Q87 43 156 39Q224 40 232 109L196 97 130 105Z" />
          <path d="M86 111Q159 80 239 108L219 126Q153 102 86 119Z" />
          <path d="M157 40Q135 67 139 100" fill="none" />
        </g>
      )}
      <path
        d="M91 268L116 297 95 369M233 268L210 297 230 369"
        fill="none"
        stroke="#d4af67"
        strokeWidth="2"
      />
      <path d="M152 289L166 314 151 338 137 313Z" fill={uniform} />
      {c.accessories.includes("scarf") && (
        <path
          d="M132 243Q159 258 189 241L193 255 168 266 184 313 167 325 150 266 131 256Z"
          fill="#c45542"
          stroke="#d4af67"
        />
      )}
    </svg>
  );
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
      aria-label={coins ? "Trofeo Derby Coins" : "Trofeo del Derby"}
    >
      <title>{coins ? "Derby Coins" : "Campeonato de carreras"}</title>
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
