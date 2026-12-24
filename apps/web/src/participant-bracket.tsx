import type { EditionSnapshot } from "@derby/contracts/tournament";
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { FocusPanel } from "./admin-ui.js";
import {
  CornerLandscape,
  GoldTrophy,
  ParticipantIcon,
  TournamentLandscape,
} from "./participant-art.js";
import {
  participantBracketLayout,
  participantConnector,
  participantRaceStatus,
  participantRoute,
} from "./lib/participant-bracket.js";
import type { TVMatch } from "./lib/tv-bracket.js";
import "./participant-bracket.css";

export function ParticipantBracket({
  state,
  participantId,
}: {
  state: EditionSnapshot;
  participantId: number | null;
}) {
  const layout = useMemo(
    () => participantBracketLayout(state.tournament),
    [state.tournament],
  );
  const route = participantRoute(layout, participantId);
  const [highlight, setHighlight] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const final = useRef<HTMLButtonElement>(null);
  const structure = `${state.editionId}:${layout.nodes
    .map((n) => n.key)
    .sort()
    .join(",")}`;
  useLayoutEffect(() => {
    const el = viewport.current;
    if (structure && el) el.scrollLeft = (el.scrollWidth - el.clientWidth) / 2;
  }, [structure]);
  const champion =
    state.edition.status === "completed" && state.championships.final
      ? state.participants.find(
          (p) => p.id === state.championships.raceChampionId,
        )
      : undefined;
  const name = (id: number | undefined) =>
    state.participants.find((p) => p.id === id)?.displayName ??
    "Participante por consultar";
  const slotName = (slot: TVMatch["a"]) =>
    slot.kind === "participant"
      ? name(slot.participantId)
      : `Ganador de C${slot.matchId}`;
  const selectedNode = layout.nodes.find((n) => n.key === selected);
  const match = selectedNode?.match;
  function focusCard(target: HTMLButtonElement | null) {
    const el = viewport.current;
    if (!el || !target) return;
    const behavior = matchMedia("(prefers-reduced-motion: reduce)").matches
      ? "instant"
      : "smooth";
    el.scrollTo({
      left: target.offsetLeft + target.offsetWidth / 2 - el.clientWidth / 2,
      behavior,
    });
    window.scrollTo({
      top:
        window.scrollY +
        target.getBoundingClientRect().top -
        Math.max(24, (window.innerHeight - 100 - target.offsetHeight) / 2),
      behavior,
    });
    target.focus({ preventScroll: true });
  }
  function entrants(m: TVMatch, detail = false) {
    return [m.a, m.b].map((slot, i) => {
      const id = slot.kind === "participant" ? slot.participantId : null;
      const winner = !!m.result?.revisionId && m.result.winnerId === id;
      return (
        <span
          className={`participant-tree-entrant ${winner ? "winner" : ""}`}
          key={i === 0 ? "a" : "b"}
        >
          <span className={detail ? "" : "participant-tree-name"}>
            {slotName(slot)}
          </span>
          {id !== null && id === participantId && (
            <small className="participant-tree-you">TÚ</small>
          )}
          {winner && (
            <span role="img" aria-label="Ganador oficial">
              ✓
            </span>
          )}
        </span>
      );
    });
  }
  return (
    <div className="participant-bracket">
      <div className="participant-bracket-intro">
        <TournamentLandscape />
        <p className="eyebrow">EL CAMINO AL TÍTULO</p>
        <h3>Tu torneo, de punta a punta.</h3>
        <p>
          {state.participants.filter((p) => p.canRace).length} participantes ·
          Eliminación directa
        </p>
        {layout.nodes.length > 0 && (
          <>
            <div className="participant-bracket-controls">
              <button
                type="button"
                aria-pressed={highlight}
                disabled={!route.cards.size}
                onClick={() => {
                  setHighlight((v) => !v);
                  const latest = layout.nodes
                    .filter((n) => route.cards.has(n.key))
                    .sort((a, b) => b.round - a.round)[0];
                  if (latest)
                    focusCard(
                      viewport.current?.querySelector<HTMLButtonElement>(
                        `[data-node-key="${latest.key}"]`,
                      ) ?? null,
                    );
                }}
              >
                <ParticipantIcon name="route" />
                Mi recorrido
              </button>
              <button type="button" onClick={() => focusCard(final.current)}>
                <ParticipantIcon name="trophy" /> Ver final
              </button>
            </div>
            {!route.cards.size && (
              <p className="participant-bracket-hint">
                No tienes un recorrido de carreras en este cuadro.
              </p>
            )}
          </>
        )}
      </div>
      {!layout.nodes.length ? (
        <p className="participant-bracket-hint">
          El cuadro aparecerá cuando se prepare el torneo.
        </p>
      ) : (
        <>
          <p className="participant-bracket-hint participant-explore-hint">
            <span aria-hidden="true">↔</span> Desliza el cuadro para explorar
            los cruces
          </p>
          <div className="participant-bracket-frame">
            <section
              className="participant-bracket-viewport"
              ref={viewport}
              aria-label="Cuadro del torneo; desplazamiento horizontal"
              // biome-ignore lint/a11y/noNoninteractiveTabindex: Keyboard users need native arrow-key horizontal scrolling.
              tabIndex={0}
            >
              <div
                className="participant-bracket-canvas"
                style={{ width: layout.width, height: layout.height }}
              >
                <svg
                  className="participant-bracket-connectors"
                  width={layout.width}
                  height={layout.height}
                  viewBox={`0 0 ${layout.width} ${layout.height}`}
                  aria-hidden="true"
                >
                  {layout.edges.map((e) => (
                    <path
                      key={e.key}
                      data-feeder={e.from.key}
                      data-destination={e.to.key}
                      className={
                        highlight && route.confirmed.has(e.key)
                          ? "route-confirmed"
                          : highlight && route.possible.has(e.key)
                            ? "route-possible"
                            : ""
                      }
                      d={participantConnector(e.from, e.to)}
                    />
                  ))}
                </svg>
                {layout.headings.map((h) => (
                  <div
                    className="participant-bracket-stage"
                    key={h.key}
                    style={{ top: h.y }}
                  >
                    {h.label}
                  </div>
                ))}
                {layout.nodes.map((node) => (
                  <button
                    type="button"
                    key={node.key}
                    ref={node.final ? final : undefined}
                    data-race-id={node.match?.id}
                    data-race-status={node.match?.status}
                    data-bye={node.participantId}
                    data-node-key={node.key}
                    className={`participant-tree-card ${node.final ? "participant-tree-final" : ""} ${highlight && route.cards.has(node.key) ? "route-card" : ""}`}
                    style={{
                      left: node.x,
                      top: node.y,
                      width: node.width,
                      height: node.height,
                    }}
                    onClick={() => setSelected(node.key)}
                    aria-label={
                      node.match
                        ? `C${node.match.id} · ${participantRaceStatus[node.match.status]} · ${slotName(node.match.a)} contra ${slotName(node.match.b)}`
                        : `${name(node.participantId)} · Pase directo`
                    }
                  >
                    {node.final && (
                      <span className="participant-final-honor">
                        <GoldTrophy />
                        <span className="eyebrow">
                          {champion ? "CAMPEÓN DE CARRERAS" : "LA GRAN FINAL"}
                        </span>
                        <strong>
                          {champion?.displayName ?? "El título espera"}
                        </strong>
                      </span>
                    )}
                    {node.match ? (
                      <>
                        <span className="participant-tree-ribbon">
                          <span>C{node.match.id}</span>
                          <span>
                            {participantRaceStatus[node.match.status]}
                          </span>
                        </span>
                        {entrants(node.match)}
                      </>
                    ) : (
                      <>
                        <span className="participant-tree-ribbon">
                          Pase directo
                        </span>
                        <span className="participant-tree-entrant">
                          <span>{name(node.participantId)}</span>
                          {node.participantId === participantId && (
                            <small className="participant-tree-you">TÚ</small>
                          )}
                        </span>
                      </>
                    )}
                  </button>
                ))}
              </div>
            </section>
            <CornerLandscape />
          </div>
          <div className="participant-bracket-legend">
            <dl>
              <div>
                <dt>
                  <span aria-hidden="true">✓</span> Ganador
                </dt>
                <dd>Ganador oficial de la carrera.</dd>
              </div>
              <div>
                <dt>
                  <span className="participant-tree-you">TÚ</span> Tu
                  participación
                </dt>
                <dd>Tu participante en el torneo.</dd>
              </div>
              {highlight && (
                <div>
                  <dt>
                    <span className="participant-legend-line" /> Recorrido
                  </dt>
                  <dd>
                    Línea continua: avance confirmado; discontinua: posible
                    avance.
                  </dd>
                </div>
              )}
            </dl>
            <p>
              Toca una carrera para ver su detalle.
              {state.tournament.byes.length > 0
                ? " Pase directo: avance sin carrera."
                : ""}
            </p>
            <CornerLandscape />
          </div>
        </>
      )}
      <FocusPanel
        open={!!selectedNode}
        title={match ? `Carrera C${match.id}` : "Pase directo"}
        onClose={() => setSelected(null)}
      >
        {selectedNode && !match && (
          <p>{name(selectedNode.participantId)} · Pase directo</p>
        )}
        {match && (
          <div className="participant-match-detail">
            <p>{participantRaceStatus[match.status]}</p>
            {entrants(match, true)}
            {match.result && (
              <p>
                {match.result.revisionId
                  ? "Ganador oficial"
                  : "Resultado provisional"}
                : {name(match.result.winnerId)}
              </p>
            )}
          </div>
        )}
      </FocusPanel>
    </div>
  );
}
