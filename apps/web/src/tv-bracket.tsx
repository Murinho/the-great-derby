import type { EditionSnapshot } from "@derby/contracts/tournament";
import { memo, useLayoutEffect, useMemo, useRef } from "react";
import { Trophy } from "./broadcast-art.js";
import { connectorPath, tvBracketLayout } from "./lib/tv-bracket.js";

export const TVBracket = memo(function TVBracket({
  state,
}: {
  state: EditionSnapshot;
}) {
  const layout = useMemo(
    () => tvBracketLayout(state.tournament),
    [state.tournament],
  );
  const viewport = useRef<HTMLDivElement>(null);
  // A new edition/draw may be centered once; SSE results and resizes must not
  // reset the operator's subsequent scroll position.
  const structure = `${state.editionId}:${layout.nodes
    .map((n) => n.key)
    .sort()
    .join(",")}`;
  useLayoutEffect(() => {
    if (structure && viewport.current) {
      const element = viewport.current;
      element.scrollTop = (element.scrollHeight - element.clientHeight) / 2;
    }
  }, [structure]);
  if (!layout.nodes.length) return <p>El cuadro aún no está confirmado.</p>;
  const champion =
    state.edition.status === "completed" && state.championships.final
      ? state.participants.find(
          (p) => p.id === state.championships.raceChampionId,
        )
      : undefined;
  const matches = layout.nodes.flatMap((n) => (n.match ? [n.match] : []));
  return (
    <div className="tv-tournament">
      <div className="tv-bracket-headings">
        {layout.headings.map((h, i) => (
          <span
            key={i === layout.levels - 1 ? "final" : `column-${i}`}
            style={{ left: `${h.x}%`, width: `${h.width}%` }}
          >
            {h.label}
          </span>
        ))}
      </div>
      <div className="tv-bracket-viewport" ref={viewport}>
        <div
          className="tv-bracket-canvas"
          style={{ aspectRatio: `100 / ${layout.height}` }}
        >
          <svg
            className="tv-bracket-connectors"
            viewBox={`0 0 100 ${layout.height}`}
            aria-hidden="true"
          >
            {layout.edges.map((e) => (
              <path
                key={e.key}
                data-feeder={e.key}
                data-destination={e.to.match?.id}
                d={connectorPath(e.from, e.to, e.slot)}
              />
            ))}
          </svg>
          {layout.nodes.map((node) => {
            const m = node.match;
            const final = m?.roundNumber === layout.levels;
            const participant = state.participants.find(
              (p) => p.id === node.participantId,
            );
            return (
              <div
                key={node.key}
                data-race-id={m?.id}
                data-bye={m ? undefined : node.participantId}
                className={`tv-tree-card ${final ? "tv-tree-final" : ""} ${!m ? "tv-tree-bye" : ""} ${m?.result?.revisionId ? "completed" : ""} ${m && state.currentMatch?.id === m.id ? "active" : ""}`}
                style={{
                  left: `${node.x}%`,
                  top: `${(node.y / layout.height) * 100}%`,
                  width: `${node.width}%`,
                  height: `${(node.height / layout.height) * 100}%`,
                }}
              >
                {m ? (
                  <>
                    {final && (
                      <div className="tv-final-honor">
                        <Trophy />
                        <p>
                          {champion ? "CAMPEÓN DE CARRERAS" : "LA GRAN FINAL"}
                        </p>
                        {champion && <strong>{champion.displayName}</strong>}
                      </div>
                    )}
                    <p className="tv-tree-ribbon">C{m.id}</p>
                    {[m.a, m.b].map((slot, i) => {
                      const p =
                        slot.kind === "participant"
                          ? state.participants.find(
                              (p) => p.id === slot.participantId,
                            )
                          : undefined;
                      return (
                        <div
                          className="tv-tree-entrant"
                          key={i === 0 ? "a" : "b"}
                        >
                          <strong>{p?.displayName ?? "Por definir"}</strong>
                          {p &&
                            m.result?.revisionId &&
                            m.result.winnerId === p.id && (
                              <span role="img" aria-label="Ganador oficial">
                                ✓
                              </span>
                            )}
                          {slot.kind === "winner" && (
                            <small>Ganador de C{slot.matchId}</small>
                          )}
                        </div>
                      );
                    })}
                  </>
                ) : (
                  <>
                    <p>Pase directo</p>
                    <strong>{participant?.displayName ?? "Por definir"}</strong>
                  </>
                )}
              </div>
            );
          })}
        </div>
      </div>
      <p className="tv-bracket-footer">
        {matches.length} carreras · {state.tournament.byes.length} pases
        directos · {matches.filter((m) => m.result?.revisionId).length}{" "}
        resultados oficiales
      </p>
    </div>
  );
});
