import type { EditionSnapshot } from "@derby/contracts/tournament";

type Tournament = EditionSnapshot["tournament"];
export type TVMatch = Tournament["rounds"][number]["matches"][number];
export type BracketBox = {
  key: string;
  x: number;
  y: number;
  width: number;
  height: number;
  match?: TVMatch;
  participantId?: number;
};
export function roundLabel(slots: number) {
  return (
    (
      {
        2: "Final",
        4: "Semifinal",
        8: "Cuartos",
        16: "Octavos",
        32: "16vos",
      } as Record<number, string>
    )[slots] ?? `${slots / 2}vos`
  );
}
export function matchRoundLabel(tournament: Tournament, roundNumber: number) {
  const finalRound = Math.max(...tournament.rounds.map((r) => r.roundNumber));
  const slots = 2 ** (finalRound - roundNumber + 1);
  const label = roundLabel(slots);
  return slots > 4 ? `${label} de final` : label;
}
/** Coordinates come from persisted round/position, never execution order or
 * resolved entrants. validBracket validates the persisted parent position and slot. */
export function tvBracketLayout(tournament: Tournament) {
  const matches = tournament.rounds.flatMap((r) => r.matches);
  const levels = Math.max(0, ...tournament.rounds.map((r) => r.roundNumber));
  const columns = Math.max(1, levels * 2 - 1);
  const gap = 1.2;
  const width = Math.min(18, (100 - gap * (columns - 1)) / (columns + 0.5));
  const finalWidth = width * 1.5;
  const cardHeight = 11.8;
  const pitch = 12.4;
  const height = Math.max(30, 2 ** Math.max(0, levels - 2) * pitch);
  function box(round: number, position: number): Omit<BracketBox, "key"> {
    const count = 2 ** (levels - round);
    if (count === 1)
      return {
        x: (100 - finalWidth) / 2,
        y: (height - 25) / 2,
        width: finalWidth,
        height: 25,
      };
    const half = count / 2;
    const right = position > half;
    const index = (position - 1) % half;
    const x = (round - 1) * (width + gap);
    return {
      x: right ? 100 - x - width : x,
      y: ((index + 0.5) * height) / half - cardHeight / 2,
      width,
      height: cardHeight,
    };
  }
  const nodes: BracketBox[] = matches.map((match) => ({
    key: `race-${match.id}`,
    ...box(match.roundNumber, match.bracketPosition),
    match,
  }));
  const edges: {
    key: string;
    from: BracketBox;
    to: BracketBox;
    slot: number;
  }[] = [];
  for (const node of [...nodes]) {
    const m = node.match;
    if (!m || m.roundNumber === levels) continue;
    const parent = nodes.find(
      (n) =>
        n.match?.roundNumber === m.roundNumber + 1 &&
        n.match.bracketPosition === Math.ceil(m.bracketPosition / 2),
    );
    if (parent)
      edges.push({
        key: node.key,
        from: node,
        to: parent,
        slot: m.bracketPosition % 2 ? 1 : 2,
      });
  }
  for (const bye of tournament.byes) {
    const parent = nodes.find((n) => n.match?.id === bye.destinationMatchId);
    if (!parent?.match) continue;
    const node: BracketBox = {
      key: `bye-${bye.destinationMatchId}-${bye.destinationSlot}`,
      ...box(1, (parent.match.bracketPosition - 1) * 2 + bye.destinationSlot),
      participantId: bye.participantId,
    };
    nodes.push(node);
    edges.push({
      key: node.key,
      from: node,
      to: parent,
      slot: bye.destinationSlot,
    });
  }
  const headings = Array.from({ length: columns }, (_, i) => {
    const round = Math.min(i + 1, columns - i);
    const center = i === levels - 1;
    const x = center
      ? (100 - finalWidth) / 2
      : i < levels - 1
        ? i * (width + gap)
        : 100 - (columns - i) * (width + gap) + gap;
    return {
      x,
      width: center ? finalWidth : width,
      label: roundLabel(2 ** (levels - round + 1)),
    };
  });
  return { levels, height, nodes, edges, headings };
}

export function connectorPath(from: BracketBox, to: BracketBox, slot: number) {
  const right = from.x > to.x;
  const x1 = right ? from.x : from.x + from.width;
  const x2 = right ? to.x + to.width : to.x;
  const y1 = from.y + from.height / 2;
  // Final receives the two halves on opposite edges; other cards receive two
  // separate branches on their outward edge, adjacent to their entrant rows.
  const y2 =
    to.y +
    to.height *
      (to.height === 25
        ? slot === 1
          ? 0.7
          : 0.9
        : slot === 1
          ? 0.385
          : 0.795);
  const middle = (x1 + x2) / 2;
  return `M ${x1} ${y1} H ${middle} V ${y2} H ${x2}`;
}
