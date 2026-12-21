import type { EditionSnapshot } from "@derby/contracts/tournament";
import { roundLabel, tvBracketLayout, type BracketBox } from "./tv-bracket.js";

/** Reuse the validated persisted tree, including structural first-round byes.
 * Only geometry changes: the two halves now meet along a vertical axis. */
export function participantBracketLayout(
  tournament: EditionSnapshot["tournament"],
) {
  const tree = tvBracketLayout(tournament);
  const { levels } = tree;
  const width = Math.max(300, 2 ** Math.max(0, levels - 2) * 208 + 32);
  const finalY = Math.max(0, levels - 1) * 220 + 48;
  const height = finalY * 2 + 244;
  const nodes = tree.nodes.map((node) => {
    const parent = tree.edges.find((e) => e.from.key === node.key)?.to.match;
    const round = node.match?.roundNumber ?? 1;
    const position =
      node.match?.bracketPosition ??
      ((parent?.bracketPosition ?? 1) - 1) * 2 +
        (tree.edges.find((e) => e.from.key === node.key)?.slot ?? 1);
    const count = 2 ** (levels - round);
    const final = count === 1;
    const lower = !final && position > count / 2;
    const cardWidth = final ? 260 : 184;
    const cardHeight = final ? 244 : 140;
    const x = final
      ? (width - cardWidth) / 2
      : ((((position - 1) % (count / 2)) + 0.5) * width) / (count / 2) -
        cardWidth / 2;
    const y = final
      ? finalY
      : lower
        ? height - 48 - (round - 1) * 220 - cardHeight
        : 48 + (round - 1) * 220;
    return {
      ...node,
      x,
      y,
      width: cardWidth,
      height: cardHeight,
      round,
      lower,
      final,
    };
  });
  const edges = tree.edges.flatMap((e) => {
    const from = nodes.find((n) => n.key === e.from.key);
    const to = nodes.find((n) => n.key === e.to.key);
    return from && to ? [{ ...e, from, to }] : [];
  });
  const headings = Array.from({ length: Math.max(0, levels - 1) }, (_, i) => {
    const round = i + 1;
    const label = roundLabel(2 ** (levels - round + 1));
    return [
      {
        key: `upper-${round}`,
        label: `${label}${round === 1 ? " · Zona A" : ""}`,
        y: 16 + i * 220,
      },
      {
        key: `lower-${round}`,
        label: `${label}${round === 1 ? " · Zona B" : ""}`,
        y: height - 28 - i * 220,
      },
    ];
  }).flat();
  return { levels, width, height, nodes, edges, headings };
}
export type ParticipantLayout = ReturnType<typeof participantBracketLayout>;

export function participantConnector(from: BracketBox, to: BracketBox) {
  const lower = from.y > to.y;
  const y1 = lower ? from.y : from.y + from.height;
  const y2 = lower ? to.y + to.height : to.y;
  const middle = (y1 + y2) / 2;
  return `M ${from.x + from.width / 2} ${y1} V ${middle} H ${to.x + to.width / 2} V ${y2}`;
}

export function participantRoute(
  layout: ParticipantLayout,
  participantId: number | null,
) {
  const cards = new Set<string>();
  const confirmed = new Set<string>();
  const possible = new Set<string>();
  if (participantId === null) return { cards, confirmed, possible };
  for (const node of layout.nodes) {
    if (
      node.participantId === participantId ||
      [node.match?.a, node.match?.b].some(
        (s) => s?.kind === "participant" && s.participantId === participantId,
      )
    )
      cards.add(node.key);
  }
  for (const edge of layout.edges) {
    if (
      edge.from.participantId === participantId ||
      (cards.has(edge.from.key) &&
        edge.from.match?.result?.revisionId &&
        edge.from.match.result.winnerId === participantId)
    )
      confirmed.add(edge.key);
  }
  // Begin at the latest authoritative entrant, never place them in future slots.
  const latest = layout.nodes
    .filter((n) => cards.has(n.key))
    .sort((a, b) => b.round - a.round)[0];
  if (latest && !latest.match?.result?.revisionId) {
    let cursor = latest.key;
    for (let i = 0; i < layout.levels; i++) {
      const edge = layout.edges.find((e) => e.from.key === cursor);
      if (!edge) break;
      if (!confirmed.has(edge.key)) possible.add(edge.key);
      cursor = edge.to.key;
    }
  }
  return { cards, confirmed, possible };
}

export const participantRaceStatus = {
  scheduled: "Próxima",
  presented: "Presentada",
  betting_open: "Apuestas abiertas",
  betting_closed: "Apuestas cerradas",
  attempt_active: "En carrera",
  repeat: "Repetición",
  provisional: "Provisional",
  settled: "Finalizada",
  locked: "Finalizada",
  voided_pending_resolution: "Por resolver",
};
