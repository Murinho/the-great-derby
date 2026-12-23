import { ELO_RULES_VERSION } from "@derby/contracts";
import { InitialRating, Reconciliation } from "@derby/contracts/tournament";
import { eloAfter, predictionPreview } from "@derby/domain";
import type pg from "pg";
import type { z } from "zod";
import { validBracket } from "./mappers.js";
import {
  bracket,
  type EditionRow,
  roster,
  sceneVersion,
} from "./persistence.js";

/** Read-only, used both by diagnostic GET and under Edition lock at closure.
 * No repairs or domain writes can originate here. */
export async function reconcile(c: pg.PoolClient, e: EditionRow) {
  const issues: z.infer<typeof Reconciliation>["issues"] = [];
  function issue(
    category: (typeof issues)[number]["category"],
    references: number[],
    message: string,
  ) {
    issues.push({ category, references, message });
  }
  const people = await roster(c, e.id),
    matches = await bracket(c, e.id);
  const wallets = (
    await c.query(
      "SELECT * FROM wallets WHERE edition_id=$1 ORDER BY participant_id",
      [e.id],
    )
  ).rows;
  const bets = (
    await c.query("SELECT * FROM bets WHERE edition_id=$1 ORDER BY id", [e.id])
  ).rows;
  const ledger = (
    await c.query(
      "SELECT * FROM wallet_transactions WHERE edition_id=$1 ORDER BY id",
      [e.id],
    )
  ).rows;
  const revisions = (
    await c.query(
      "SELECT * FROM settlement_revisions WHERE edition_id=$1 ORDER BY id",
      [e.id],
    )
  ).rows;
  const started = !!e.started_at;
  if (
    started &&
    !validBracket(
      matches.map((m) => ({
        ...m,
        status: "scheduled" as const,
        betting_opened_at: null,
        participant_a_id: matches.some(
          (n) => n.next_match_id === m.id && n.next_match_slot === 1,
        )
          ? null
          : m.participant_a_id,
        participant_b_id: matches.some(
          (n) => n.next_match_id === m.id && n.next_match_slot === 2,
        )
          ? null
          : m.participant_b_id,
      })),
      people.filter((p) => p.can_race).map((p) => p.participant_id),
    )
  )
    issue("bracket", [], "La topología no corresponde al roster congelado.");
  for (const p of people)
    if (
      (started && p.can_bet) !==
      wallets.some((w) => w.participant_id === p.participant_id)
    )
      issue(
        "wallet_coverage",
        [p.participant_id],
        "La cobertura de monederos no coincide con la inscripción.",
      );
  for (const w of wallets) {
    const moves = ledger.filter((t) => t.participant_id === w.participant_id),
      confirmed = bets.filter(
        (b) => b.owner_id === w.participant_id && b.status === "confirmed",
      );
    const sum = (field: string) =>
      moves.reduce((s, t) => s + BigInt(t[field]), 0n);
    if (
      sum("available_delta") !== BigInt(w.available_balance) ||
      sum("committed_delta") !== BigInt(w.committed_balance)
    )
      issue(
        "wallet_ledger",
        [w.participant_id],
        "El saldo difiere de los movimientos.",
      );
    if (
      confirmed.reduce((s, b) => s + BigInt(b.amount), 0n) !==
      BigInt(w.committed_balance)
    )
      issue(
        "reservations",
        [w.participant_id],
        "La reserva difiere de los pronósticos confirmados.",
      );
    const credits = moves.filter((t) => t.kind === "initial_credit");
    if (
      credits.length !== 1 ||
      credits[0]?.available_delta !== String(e.initial_coins) ||
      credits[0]?.committed_delta !== "0"
    )
      issue(
        "initial_credit",
        [w.participant_id],
        "Crédito inicial ausente, repetido o incorrecto.",
      );
  }
  for (const t of ledger) {
    if (
      !wallets.some((w) => w.participant_id === t.participant_id) ||
      (t.match_id !== null && !matches.some((m) => m.id === t.match_id)) ||
      (t.bet_id !== null &&
        !bets.some(
          (b) =>
            b.id === t.bet_id &&
            b.owner_id === t.participant_id &&
            b.match_id === t.match_id,
        ))
    )
      issue("scope", [t.id], "Movimiento fuera del ámbito esperado.");
    if (["bet_won", "bet_lost", "bet_refunded"].includes(t.kind)) {
      const b = bets.find((b) => b.id === t.bet_id),
        r = revisions.find((r) => r.id === t.settlement_revision_id),
        m = matches.find((m) => m.id === t.match_id);
      if (!b || !r || !m || r.match_id !== m.id)
        issue("revision", [t.id], "Movimiento sin resolución compatible.");
      else {
        const won = b.selected_participant_id === r.winner_id,
          refund = r.kind === "forfeit" || r.kind === "void";
        const multiplier =
          b.selected_participant_id === m.participant_a_id
            ? m.multiplier_a_cents
            : m.multiplier_b_cents;
        const expected = refund
          ? BigInt(b.amount)
          : won && multiplier
            ? predictionPreview(
                BigInt(b.amount),
                BigInt(multiplier),
                b.power_factor,
              ).totalReturn
            : 0n;
        if (
          t.kind !== (refund ? "bet_refunded" : won ? "bet_won" : "bet_lost") ||
          BigInt(t.available_delta) !== expected ||
          BigInt(t.committed_delta) !== -BigInt(b.amount)
        )
          issue(
            "revision",
            [t.id],
            "El movimiento difiere de la resolución exacta del pronóstico.",
          );
      }
    }
    if (t.kind === "settlement_reversed") {
      const original = ledger.find(
          (o) => o.id === t.compensates_transaction_id,
        ),
        r = revisions.find((r) => r.id === t.settlement_revision_id);
      if (
        !original ||
        !r ||
        r.kind !== "reversal" ||
        r.reverses_revision_id !== original.settlement_revision_id ||
        original.participant_id !== t.participant_id ||
        original.bet_id !== t.bet_id ||
        BigInt(t.available_delta) !== -BigInt(original.available_delta) ||
        BigInt(t.committed_delta) !== -BigInt(original.committed_delta) ||
        ledger.filter((o) => o.compensates_transaction_id === original.id)
          .length !== 1
      )
        issue(
          "compensation",
          [t.id],
          "Compensación sin correspondencia exacta.",
        );
    }
  }
  for (const b of bets) {
    const m = matches.find((m) => m.id === b.match_id),
      p = people.find((p) => p.participant_id === b.owner_id),
      r = revisions.find((r) => r.id === b.settlement_revision_id);
    if (
      !m ||
      !p?.can_bet ||
      ![m.participant_a_id, m.participant_b_id].includes(
        b.selected_participant_id,
      )
    )
      issue("scope", [b.id], "Pronóstico o selección fuera del ámbito.");
    if (
      b.power_factor !== 1 &&
      b.status !== "voided" &&
      bets.filter(
        (o) =>
          o.owner_id === b.owner_id &&
          o.power_factor === b.power_factor &&
          o.status !== "voided",
      ).length !== 1
    )
      issue("power_use", [b.id], "Uso de poder incompatible.");
    if (
      b.status !== "confirmed" &&
      (!r ||
        r.match_id !== b.match_id ||
        (b.status === "voided"
          ? !["void", "forfeit"].includes(r.kind) ||
            (r.kind === "forfeit" && !r.is_effective)
          : !r.is_effective ||
            r.kind !== "physical" ||
            (b.status === "won") !==
              (b.selected_participant_id === r.winner_id)))
    )
      issue("revision", [b.id], "Pronóstico sin revisión vigente compatible.");
    const reserve = ledger.filter(
      (t) => t.bet_id === b.id && t.kind === "bet_reserved",
    );
    if (
      reserve.length !== 1 ||
      reserve[0]?.available_delta !== (-BigInt(b.amount)).toString() ||
      reserve[0]?.committed_delta !== b.amount
    )
      issue("reservations", [b.id], "Reserva original ausente o incorrecta.");
    if (
      r &&
      !ledger.some(
        (t) =>
          t.bet_id === b.id &&
          t.settlement_revision_id === r.id &&
          ["bet_won", "bet_lost", "bet_refunded"].includes(t.kind),
      )
    )
      issue("revision", [b.id], "Falta el movimiento de resolución.");
  }
  for (const r of revisions) {
    const m = matches.find((m) => m.id === r.match_id),
      reversals = revisions.filter((o) => o.reverses_revision_id === r.id);
    if (
      !m ||
      (r.is_effective &&
        (!["settled", "locked"].includes(m.status) ||
          !["physical", "forfeit"].includes(r.kind) ||
          ![m.participant_a_id, m.participant_b_id].includes(r.winner_id)))
    )
      issue(
        "revision",
        [r.id],
        "Resultado efectivo incompatible con el duelo.",
      );
    if (
      ["physical", "forfeit"].includes(r.kind) &&
      !r.is_effective &&
      reversals.length !== 1
    )
      issue(
        "revision",
        [r.id],
        "Resultado inefectivo sin una reversión única.",
      );
    if (r.kind === "reversal") {
      const original = revisions.find((o) => o.id === r.reverses_revision_id);
      if (
        !original ||
        original.is_effective ||
        !["physical", "forfeit"].includes(original.kind) ||
        original.match_id !== r.match_id
      )
        issue(
          "compensation",
          [r.id],
          "Reversión sin resultado objetivo válido.",
        );
      const originalMoves = ledger.filter(
        (t) => t.settlement_revision_id === original?.id,
      );
      if (
        originalMoves.some(
          (t) =>
            !ledger.some(
              (o) =>
                o.settlement_revision_id === r.id &&
                o.compensates_transaction_id === t.id,
            ),
        )
      )
        issue(
          "compensation",
          [r.id],
          "La reversión no compensa todos los movimientos.",
        );
    }
  }
  const ratings = new Map(
    people
      .filter((p) => p.can_race)
      .map((p) => [p.participant_id, p.initial_rating]),
  );
  for (const m of matches) {
    const effective = revisions.filter(
        (r) => r.match_id === m.id && r.is_effective,
      ),
      r = effective[0];
    if (["settled", "locked"].includes(m.status) !== (effective.length === 1))
      issue(
        "revision",
        [m.id],
        "El duelo no tiene exactamente su resultado efectivo.",
      );
    if (m.next_match_id) {
      const next = matches.find((n) => n.id === m.next_match_id),
        slot =
          m.next_match_slot === 1
            ? next?.participant_a_id
            : next?.participant_b_id;
      if (
        !next ||
        next.round_number !== m.round_number + 1 ||
        slot !== (r?.winner_id ?? null)
      )
        issue("bracket", [m.id], "Avance de bracket inconsistente.");
    }
    if (r) {
      if (
        m.rating_a_before !== ratings.get(m.participant_a_id ?? 0) ||
        m.rating_b_before !== ratings.get(m.participant_b_id ?? 0)
      )
        issue(
          "elo",
          [m.id],
          "El contexto previo no coincide con el historial efectivo.",
        );
      if (r.kind === "physical" && m.rating_a_before && m.rating_b_before) {
        if (
          e.rules_version === ELO_RULES_VERSION &&
          (!InitialRating.safeParse(m.rating_a_before).success ||
            !InitialRating.safeParse(m.rating_b_before).success)
        )
          issue("elo", [m.id], "Rating previo fuera del rango 1200–1800.");
        // Historical revisions are evidence. Only the current rules are recalculated.
        const elo =
          e.rules_version === ELO_RULES_VERSION &&
          InitialRating.safeParse(m.rating_a_before).success &&
          InitialRating.safeParse(m.rating_b_before).success
            ? eloAfter(
                m.rating_a_before,
                m.rating_b_before,
                r.winner_id === m.participant_a_id ? "a" : "b",
              )
            : { ratingA: r.elo_a_after, ratingB: r.elo_b_after };
        if (r.elo_a_after !== elo.ratingA || r.elo_b_after !== elo.ratingB)
          issue(
            "elo",
            [r.id],
            "Rating posterior incompatible con el resultado.",
          );
        ratings.set(m.participant_a_id ?? 0, r.elo_a_after);
        ratings.set(m.participant_b_id ?? 0, r.elo_b_after);
      }
    }
  }
  for (const p of people.filter((p) => p.can_race))
    if (p.current_rating !== ratings.get(p.participant_id))
      issue(
        "elo",
        [p.participant_id],
        "El rating actual difiere del historial efectivo.",
      );
  return Reconciliation.parse({
    editionId: e.id,
    stateVersion: e.state_version,
    sceneVersion: await sceneVersion(c, e.id),
    serverTime: new Date().toISOString(),
    ok: issues.length === 0,
    issues,
  });
}
