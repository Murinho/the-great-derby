import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { DEFAULT_CHARACTER } from "../packages/contracts/src/auth.js";
import {
  AdminSnapshot,
  AdminParticipantDetail,
  CommandReceipt,
  EditionSnapshot,
  OperationDTO,
} from "../packages/contracts/src/tournament.js";
const base = process.env.SMOKE_BASE_URL ?? "http://localhost:3212";
if (!["localhost", "127.0.0.1"].includes(new URL(base).hostname))
  throw new Error("Local smoke URL required");
const origin = process.env.APP_ORIGIN ?? "https://derby.test";
let cookie = "";
async function call(
  path: string,
  method = "GET",
  body?: unknown,
  key?: string,
) {
  const response = await fetch(`${base}${path}`, {
    method,
    headers: {
      Origin: origin,
      ...(cookie ? { Cookie: cookie } : {}),
      ...(body ? { "Content-Type": "application/json" } : {}),
      ...(key ? { "Idempotency-Key": key } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  assert.ok(response.ok, `Unexpected status: ${response.status}`);
  return response;
}
const login = await call("/api/auth/login", "POST", {
  accessCode: "ABCDEFGHJK",
  pin: "fictional-admin-secret-123",
});
cookie = login.headers.get("set-cookie")?.split(";")[0] ?? "";
assert.ok(cookie);
const created = CommandReceipt.parse(
    await (
      await call(
        "/api/admin/editions",
        "POST",
        { year: 2033, title: "Docker M03 ficticio" },
        randomUUID(),
      )
    ).json(),
  ),
  id = created.result.editionId;
const A = `/api/admin/editions/${id}`,
  E = `/api/editions/${id}`;
async function snapshot() {
  return AdminSnapshot.parse(await (await call(`${A}/snapshot`)).json());
}
for (const [index, code] of [
  "DEFGHJKLMN",
  "EFGHJKLMNP",
  "FGHJKLMNPQ",
].entries()) {
  const p = await (
    await call("/api/admin/participants", "POST", {
      defaultDisplayName: `Docker M03 ${index}`,
      defaultNickname: null,
      defaultCharacter: DEFAULT_CHARACTER,
      accessCode: code,
      pin: "000042",
    })
  ).json();
  await call(
    `${A}/participants`,
    "POST",
    {
      expectedStateVersion: (await snapshot()).publicState.stateVersion,
      participantId: p.id,
      canRace: true,
      canBet: index !== 1,
      initialRating: "1500.000000000000",
      ratingSource: "new_default",
      ratingSourceEditionId: null,
    },
    randomUUID(),
  );
}
const beforeProfile = await snapshot(),
  participantId = beforeProfile.roster[0]?.id;
assert.ok(participantId);
const profileKey = randomUUID(),
  profileBody = {
    expectedStateVersion: beforeProfile.publicState.stateVersion,
    displayName: "Docker perfil unificado",
    nickname: "Perfil compartido",
    character: { ...DEFAULT_CHARACTER, uniform: "green" },
  };
const profileReceipt = CommandReceipt.parse(
  await (
    await call(
      `${A}/participants/${participantId}`,
      "PATCH",
      profileBody,
      profileKey,
    )
  ).json(),
);
assert.deepEqual(
  await (
    await call(
      `${A}/participants/${participantId}`,
      "PATCH",
      profileBody,
      profileKey,
    )
  ).json(),
  profileReceipt,
);
const defaults = await (await call("/api/admin/participants")).json();
assert.equal(
  defaults.find((p: { id: number }) => p.id === participantId)
    ?.defaultDisplayName,
  "Docker perfil unificado",
);
assert.equal(
  (await snapshot()).roster.find((p) => p.id === participantId)?.displayName,
  "Docker perfil unificado",
);
assert.equal((await snapshot()).publicState.ranking.length, 0);
for (const path of ["bracket/generate", "bracket/confirm"])
  await call(
    `${A}/${path}`,
    "POST",
    { expectedStateVersion: (await snapshot()).publicState.stateVersion },
    randomUUID(),
  );
const key = randomUUID(),
  body = { expectedStateVersion: (await snapshot()).publicState.stateVersion };
const started = CommandReceipt.parse(
  await (await call(`${A}/start`, "POST", body, key)).json(),
);
assert.deepEqual(
  await (await call(`${A}/start`, "POST", body, key)).json(),
  started,
);
const recovered = OperationDTO.parse(
  await (await call(`/api/operations/${key}`)).json(),
);
assert.deepEqual(recovered.receipt, started);
const state = EditionSnapshot.parse(await (await call(`${E}/snapshot`)).json());
assert.equal(state.edition.status, "in_progress");
assert.equal(state.ranking.length, 2);
assert.ok(state.ranking.every((r) => r.wealth === "1000"));
assert.equal(state.tournament.rounds.flatMap((r) => r.matches).length, 2);
assert.equal(state.tournament.byes.length, 1);
const match = state.nextMatch;
assert.ok(match);
for (const path of ["present", "open-betting"])
  await call(
    `${A}/matches/${match.id}/${path}`,
    "POST",
    { expectedStateVersion: (await snapshot()).publicState.stateVersion },
    randomUUID(),
  );
const opened = await snapshot();
assert.ok(opened.publicState.currentMatch?.odds);
const owner = opened.roster.find((p) => p.canBet);
assert.ok(owner);
const competitors = [match.a, match.b].flatMap((s) =>
  s.kind === "participant" ? [s.participantId] : [],
);
const selected = competitors.includes(owner.id) ? owner.id : competitors[0];
assert.ok(selected);
const betKey = randomUUID(),
  betBody = {
    ownerId: owner.id,
    delegatedConsent: true,
    selectedParticipantId: selected,
    amount: "100",
    powerFactor: 2,
  };
const betReceipt = CommandReceipt.parse(
  await (
    await call(
      `${A}/matches/${match.id}/delegated-bets`,
      "POST",
      betBody,
      betKey,
    )
  ).json(),
);
await call(
  `${A}/matches/${match.id}/close-betting`,
  "POST",
  { expectedState: "betting_open" },
  randomUUID(),
);
assert.deepEqual(
  await (
    await call(
      `${A}/matches/${match.id}/delegated-bets`,
      "POST",
      betBody,
      betKey,
    )
  ).json(),
  betReceipt,
);
const detail = AdminParticipantDetail.parse(
  await (await call(`${A}/participants/${owner.id}`)).json(),
);
assert.deepEqual(detail.wallet, {
  available: "900",
  committed: "100",
  wealth: "1000",
});
assert.equal(
  detail.walletTransactions.filter((t) => t.kind === "bet_reserved").length,
  1,
);
assert.equal(detail.powers.find((p) => p.factor === 2)?.status, "reserved");
assert.equal(
  (await snapshot()).publicState.currentMatch?.status,
  "betting_closed",
);
await call(
  `${A}/matches/${match.id}/provisional-result`,
  "POST",
  {
    expectedStateVersion: (await snapshot()).publicState.stateVersion,
    kind: "forfeit",
    winnerId: selected,
    expectedAttemptId: null,
    reason: "Retiro de ensayo Docker",
  },
  randomUUID(),
);
const settleKey = randomUUID(),
  settleBody = {
    expectedStateVersion: (await snapshot()).publicState.stateVersion,
    expectedRevision: 0,
    expectedWinnerId: selected,
    expectedAttemptId: null,
  };
const settled = CommandReceipt.parse(
  await (
    await call(`${A}/matches/${match.id}/settle`, "POST", settleBody, settleKey)
  ).json(),
);
assert.ok(settled.result.revision?.revisionId);
assert.equal(settled.result.revision?.kind, "forfeit");
assert.deepEqual(
  await (
    await call(`${A}/matches/${match.id}/settle`, "POST", settleBody, settleKey)
  ).json(),
  settled,
);
const refunded = AdminParticipantDetail.parse(
  await (await call(`${A}/participants/${owner.id}`)).json(),
);
assert.deepEqual(refunded.wallet, {
  available: "1000",
  committed: "0",
  wealth: "1000",
});
assert.equal(refunded.betHistory[0]?.payout, "100");
assert.equal(refunded.powers.find((p) => p.factor === 2)?.status, "available");
assert.equal(
  refunded.walletTransactions.filter((t) => t.kind === "bet_refunded").length,
  1,
);
console.log(
  "Docker M03/M04/M05 setup, prediction, atomic forfeit refund and settlement replay passed with restricted runtime",
);
// M06 uses the same restricted runtime: compensations append to the ledger.
const rollbackKey = randomUUID(),
  rollbackBody = {
    expectedStateVersion: (await snapshot()).publicState.stateVersion,
    targetRevisionId: settled.result.revision?.revisionId,
    reason: "Corrección de ensayo Docker",
    confirm: true,
  };
const reversed = CommandReceipt.parse(
  await (
    await call(
      `${A}/matches/${match.id}/rollback`,
      "POST",
      rollbackBody,
      rollbackKey,
    )
  ).json(),
);
assert.equal(reversed.result.recoveryRevision?.kind, "reversal");
const restored = AdminParticipantDetail.parse(
  await (await call(`${A}/participants/${owner.id}`)).json(),
);
assert.deepEqual(restored.wallet, {
  available: "900",
  committed: "100",
  wealth: "1000",
});
assert.equal(restored.powers.find((p) => p.factor === 2)?.status, "reserved");
assert.equal(
  restored.walletTransactions.filter((t) => t.kind === "settlement_reversed")
    .length,
  1,
);
await call(
  `${A}/matches/${match.id}/settle`,
  "POST",
  {
    ...settleBody,
    expectedStateVersion: (await snapshot()).publicState.stateVersion,
    expectedRevision: 2,
  },
  randomUUID(),
);
await call(
  `${A}/pause`,
  "POST",
  {
    expectedStateVersion: (await snapshot()).publicState.stateVersion,
    reason: "Pausa de ensayo Docker",
  },
  randomUUID(),
);
await call(
  `${A}/resume`,
  "POST",
  { expectedStateVersion: (await snapshot()).publicState.stateVersion },
  randomUUID(),
);
const finalMatch = (await snapshot()).publicState.nextMatch;
assert.ok(finalMatch);
await call(
  `${A}/matches/${finalMatch.id}/void`,
  "POST",
  {
    expectedStateVersion: (await snapshot()).publicState.stateVersion,
    expectedAttemptId: null,
    reason: "Anulación de ensayo Docker",
    confirm: true,
  },
  randomUUID(),
);
await call(
  `${A}/matches/${finalMatch.id}/reschedule`,
  "POST",
  { expectedStateVersion: (await snapshot()).publicState.stateVersion },
  randomUUID(),
);
assert.equal((await snapshot()).publicState.currentMatch?.odds, null);
assert.equal(finalMatch.a.kind, "participant");
assert.equal(finalMatch.b.kind, "participant");
const finalWinner =
  finalMatch.a.kind === "participant" ? finalMatch.a.participantId : 0;
await call(
  `${A}/matches/${finalMatch.id}/provisional-result`,
  "POST",
  {
    expectedStateVersion: (await snapshot()).publicState.stateVersion,
    kind: "forfeit",
    winnerId: finalWinner,
    expectedAttemptId: null,
    reason: "Retiro válido de ensayo Docker",
  },
  randomUUID(),
);
await call(
  `${A}/matches/${finalMatch.id}/settle`,
  "POST",
  {
    expectedStateVersion: (await snapshot()).publicState.stateVersion,
    expectedWinnerId: finalWinner,
    expectedAttemptId: null,
    expectedRevision: 1,
  },
  randomUUID(),
);
assert.equal((await (await call(`${A}/reconciliation`)).json()).ok, true);
await call(
  `${A}/close`,
  "POST",
  { expectedStateVersion: (await snapshot()).publicState.stateVersion },
  randomUUID(),
);
const finalState = (await snapshot()).publicState;
assert.equal(finalState.edition.status, "completed");
assert.equal(finalState.championships.final, true);
assert.equal(finalState.championships.raceChampionId, finalWinner);
assert.deepEqual(finalState.championships.coinChampionIds, []);
const exportResponse = await call(`${A}/export`);
assert.equal(exportResponse.headers.get("cache-control"), "no-store");
const archive = await exportResponse.json();
assert.equal(archive.schemaVersion, 1);
assert.equal(archive.reconciliation.ok, true);
assert.doesNotMatch(
  JSON.stringify(archive),
  /pin_hash|token_hash|access_code_digest|payload_fingerprint|response_body/,
);
assert.deepEqual(
  await (
    await call(
      `${A}/matches/${match.id}/rollback`,
      "POST",
      rollbackBody,
      rollbackKey,
    )
  ).json(),
  reversed,
);
console.log(
  "Docker M06 recovery, compensation, reconciliation, sanitized export and immutable closure passed with restricted runtime",
);

// M07 historical presentation uses only its existing table and restricted grants.
const B = `/api/editions/${id}/broadcast`;
const beforeBroadcast = await snapshot();
const broadcastState = await (await call(B)).json();
const neutralBody = {
  command: "neutral",
  mode: "manual",
  expectedSceneVersion: broadcastState.sceneVersion,
};
const sceneKey = randomUUID();
const presentation = await (
  await call(`${A}/broadcast`, "POST", neutralBody, sceneKey)
).json();
assert.deepEqual(
  await (await call(`${A}/broadcast`, "POST", neutralBody, sceneKey)).json(),
  presentation,
);
const afterBroadcast = await snapshot();
assert.deepEqual(
  afterBroadcast.publicState.championships,
  beforeBroadcast.publicState.championships,
);
assert.deepEqual(
  afterBroadcast.publicState.leaderboard,
  beforeBroadcast.publicState.leaderboard,
);
assert.deepEqual(
  afterBroadcast.publicState.tournament,
  beforeBroadcast.publicState.tournament,
);
assert.equal((await (await call(B)).json()).mode, "manual");
assert.equal((await (await call(`${A}/reconciliation`)).json()).ok, true);
console.log(
  "Docker M07 broadcast, durable replay and immutable competitive projection passed with restricted runtime",
);
