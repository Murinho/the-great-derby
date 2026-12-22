type StatisticIconName = "target" | "coins" | "streak" | "chart" | "rise";

/** Small presentation-only symbols for the participant's statistics. */
export function StatisticIcon({ name }: { name: StatisticIconName }) {
  return (
    <svg
      viewBox="0 0 32 32"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {name === "target" ? (
        <>
          <circle cx="14" cy="18" r="11" />
          <circle cx="14" cy="18" r="7" />
          <circle cx="14" cy="18" r="2" />
          <path d="m14 18 12-12m-5 5V5l5-3v6l4 1-5 4z" />
        </>
      ) : name === "coins" ? (
        <>
          <ellipse cx="11" cy="20" rx="8" ry="3.5" />
          <path d="M3 20v6c0 5 16 5 16 0v-6M3 23c0 5 16 5 16 0" />
          <ellipse cx="22" cy="7" rx="8" ry="3.5" />
          <path d="M14 7v6c0 5 16 5 16 0V7m-10 9v5c5 1 10-1 10-4v-4M14 10c0 5 16 5 16 0" />
        </>
      ) : name === "streak" ? (
        <path d="m18 2-13 17h10l-3 11 15-19H16z" fill="#e4bb5d" />
      ) : name === "chart" ? (
        <>
          <path d="M3 29h27M6 27V18h5v9m4 0V9h5v18m4 0V4h5v23" fill="#e4bb5d" />
          <path d="m3 12 7-7 4 2 5-5" />
        </>
      ) : (
        <path d="m3 20 8-8 5 5L27 6m-7 0h7v7M3 28l8-8 5 5 11-11m-7 0h7v7" />
      )}
    </svg>
  );
}
