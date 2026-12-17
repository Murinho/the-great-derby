import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { DEFAULT_CHARACTER } from "../packages/contracts/src/auth.js";
import {
  AdminSnapshot,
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
console.log(
  "Docker M03 tournament setup, atomic profile, start, exact credits, snapshot and receipt replay passed with restricted runtime",
);
