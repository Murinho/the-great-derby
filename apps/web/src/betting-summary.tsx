import type { ReactNode } from "react";
import { predictionNet } from "./lib/balance-history.js";
import type { BettingView } from "./lib/betting-view.js";
import { coins } from "./lib/coins.js";
import { WinterScene } from "./participant-art.js";
import "./betting-summary.css";

type Summary = Extract<BettingView, { kind: "summary" }>;

function Icon({
  kind,
}: {
  kind: "flag" | "ticket" | "trophy" | "check" | "minus";
}) {
  return (
    <svg
      viewBox="0 0 48 48"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {kind === "flag" ? (
        <path d="M10 42V6c9-4 15 9 28 3-5 15-16 14-28 10" />
      ) : kind === "ticket" ? (
        <g transform="rotate(-16 24 24)">
          <path d="M7 13h34v8a4 4 0 0 0 0 8v6H7v-6a4 4 0 0 0 0-8z" />
          <path d="M30 14v3m0 5v4m0 5v3" />
        </g>
      ) : kind === "trophy" ? (
        <path d="M14 6h20v13a10 10 0 0 1-20 0zM14 10H6v6a9 9 0 0 0 10 9m18-15h8v6a9 9 0 0 1-10 9M24 29v9m-8 4h16l-5-4h-6z" />
      ) : kind === "check" ? (
        <path d="m11 25 8 8 18-21" />
      ) : (
        <path d="M12 24h24" />
      )}
    </svg>
  );
}

export function BettingWaiting({ finished = false }: { finished?: boolean }) {
  return (
    <section
      className="betting-waiting"
      aria-label={finished ? "Torneo terminado" : "Esperando carrera"}
    >
      <div className="betting-illustration">
        <Icon kind="flag" />
      </div>
      <h3>
        {finished
          ? "El torneo ha terminado"
          : "Preparando la siguiente carrera"}
      </h3>
      {!finished && (
        <>
          <p>Las apuestas aparecerán aquí cuando se abran.</p>
          <p className="betting-auto">
            <span />
            Se actualizará automáticamente
          </p>
        </>
      )}
    </section>
  );
}

function Detail({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

export function BettingSummary({
  summary,
  showWaiting = true,
}: {
  summary: Summary;
  showWaiting?: boolean;
}) {
  const { bet, outcome, winner, selected, finished } = summary;
  const noBet = outcome === "no-bet";
  const refund = outcome === "voided";
  const net = bet ? predictionNet(bet) : null;
  const badge = {
    won: "Acertaste",
    lost: "Sin acierto",
    voided: "Reembolsada",
    "no-bet": "Sin apuesta",
  }[outcome];
  return (
    <>
      <article
        className={`betting-summary betting-summary-${outcome}`}
        aria-label="Resumen de la carrera anterior"
      >
        <div className="betting-summary-heading">
          <h3>Carrera anterior</h3>
          <span className="betting-outcome">
            {(outcome === "won" || outcome === "lost") && (
              <Icon kind={outcome === "won" ? "check" : "minus"} />
            )}
            {badge}
          </span>
        </div>
        <p className="betting-race-label">
          {summary.raceLabel} · Resultado confirmado
        </p>
        {noBet ? (
          <div className="betting-no-bet">
            <div className="betting-illustration">
              <Icon kind="ticket" />
            </div>
            <h4>No tuviste apuesta en la carrera anterior</h4>
            <p>
              {finished
                ? "El torneo ha terminado."
                : "Puedes participar en la siguiente."}
            </p>
          </div>
        ) : refund ? (
          <div className="betting-refund">
            <h4>Tu apuesta fue reembolsada</h4>
            <p>
              Devolución oficial
              {bet && bet.powerFactor !== 1
                ? ` · Poder ×${bet.powerFactor} liberado`
                : ""}
              .
            </p>
          </div>
        ) : (
          <div className="betting-net">
            <strong>
              {net !== null &&
                `${net > 0n ? "+" : net < 0n ? "−" : ""}${coins(net < 0n ? -net : net)} DC`}
            </strong>
            <span>{outcome === "won" ? "Ganancia neta" : "Pérdida neta"}</span>
          </div>
        )}
        <div className="betting-winter">
          <WinterScene trophy={outcome === "won"} />
        </div>
        <dl className="betting-details">
          {bet && (
            <Detail label="Tu apuesta">
              <span>{selected}</span>
              {bet.powerFactor !== 1 && (
                <span className="power-badge">×{bet.powerFactor}</span>
              )}
            </Detail>
          )}
          <Detail label="Ganó">
            <span className="betting-winner">
              <Icon kind="trophy" />
              <span>{winner}</span>
            </span>
          </Detail>
        </dl>
        {bet && (
          <>
            <dl className="betting-details betting-finances">
              <Detail label="Apostaste">{coins(bet.amount)} DC</Detail>
              <Detail label={refund ? "Devuelto" : "Recibiste"}>
                {coins(bet.payout ?? "0")} DC
              </Detail>
            </dl>
            {outcome === "won" && (
              <p className="betting-includes">
                Incluye tus {coins(bet.amount)} DC apostados.
              </p>
            )}
          </>
        )}
      </article>
      {showWaiting && (finished || summary.hasNext) && (
        <div className="betting-wait-strip">
          <Icon kind="flag" />
          <div>
            <p>
              {finished
                ? "El torneo ha terminado"
                : "Esperando la siguiente carrera"}
            </p>
            {!finished && <span>Se actualizará automáticamente</span>}
          </div>
        </div>
      )}
    </>
  );
}
