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
