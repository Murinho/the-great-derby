/** Destructive local rehearsal. Never accepts a remote app or database target. */
import assert from "node:assert/strict";
import { execFileSync, fork } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import {
  access,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import http from "node:http";
import https from "node:https";
import os from "node:os";
import { join } from "node:path";
import { performance } from "node:perf_hooks";
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "@playwright/test";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";
import sharp from "sharp";
import {
  accessCodeDigest,
  CredentialHasher,
} from "../../apps/server/dist/auth/credentials.js";
import {
  EditionSynchronization,
  versionsOf,
} from "../../apps/web/src/lib/synchronization.ts";
import { localDatabase, summary } from "./metrics.mjs";

const stopped = new AbortController();
for (const signal of ["SIGINT", "SIGTERM"])
  process.once(signal, () => stopped.abort());
const sleep = (ms) => delay(ms, undefined, { signal: stopped.signal });
const database = localDatabase(process.env.PERF_DATABASE_URL ?? "");
const output = process.env.PERF_OUTPUT ?? "private/performance/latest.json";
const soakSeconds = Number(process.env.PERF_SOAK_SECONDS ?? 0);
assert.ok(
  Number.isInteger(soakSeconds) && soakSeconds >= 0 && soakSeconds <= 1800,
);
const port = 3197,
  tlsPort = 3497,
  base = `http://127.0.0.1:${port}`,
  origin = `https://localhost:${tlsPort}`;
const directory = await mkdtemp(join(os.tmpdir(), "derby-perf-"));
const settings = {
  AUTH_HMAC_KEY: randomBytes(32).toString("hex"),
  AUTH_PEPPER: randomBytes(32).toString("hex"),
  FAMILY_ACCESS_KEY: randomBytes(24).toString("hex"),
  APP_ORIGIN: origin,
};
const owner = new pg.Pool({ connectionString: database.toString(), max: 1 });
let server, browser, proxy;
const streams = [],
  pages = [],
  sockets = new Set();
const report = {
  commit: execFileSync("git", ["rev-parse", "HEAD"], {
    encoding: "utf8",
  }).trim(),
  label: process.env.PERF_LABEL ?? "local",
  environment: {
    node: process.version,
    platform: process.platform,
    arch: process.arch,
    cpu: os.cpus()[0].model,
    logicalCpus: os.cpus().length,
    hostMemory: os.totalmem(),
    databaseLocation: "local Docker; generator/browser/server share host",
    productionBuild: true,
    startedAt: new Date().toISOString(),
    poolMax: 5,
    timeoutsMs: 1000,
  },
  workload: {
    participants: 25,
    admin: 1,
    family: 1,
    streamsTarget: 50,
    seed: "synthetic HTTP setup, all 25 race and predict; real 3s countdowns; 24 matches, first result reversed and corrected",
    thinkMs: 200,
    soakSeconds,
  },
  phases: {},
  convergence: [],
  browserRequests: {},
  browserErrors: [],
  expectedRejections: [],
  failures: [],
  sse: { events: 0, revoked: 0, reconnects: 0 },
};
let phase = "setup",
  samples = {},
  childMessages = [];
const generatorSamples = [];
let generatorCpu = process.cpuUsage(),
  generatorTime = performance.now();
const generatorTimer = setInterval(() => {
  const now = performance.now(),
    cpu = process.cpuUsage();
  if (generatorSamples.length < 20000)
    generatorSamples.push({
      cpuPercent:
        ((cpu.user - generatorCpu.user + cpu.system - generatorCpu.system) /
          1000 /
          (now - generatorTime)) *
        100,
      rss: process.memoryUsage().rss,
    });
  generatorCpu = cpu;
  generatorTime = now;
}, 1000);
function count(key, value) {
  samples[key] ??= [];
  samples[key].push(value);
}
async function ipc(message, key) {
  const pending = new Promise((resolve, reject) => {
    const timeout = setTimeout(
      () => reject(new Error("Diagnostic IPC timeout")),
      10000,
    );
    childMessages.push((event) => {
      if (!(key in event)) return false;
      clearTimeout(timeout);
      resolve(event[key]);
      return true;
    });
  });
  server.send(message);
  return pending;
}

async function request(
  cookie,
  path,
  method = "GET",
  body,
  key,
  expected = 200,
) {
  const start = performance.now();
  let response;
  try {
    response = await fetch(`${base}${path}`, {
      method,
      redirect: "error",
      signal: AbortSignal.any([AbortSignal.timeout(15000), stopped.signal]),
      headers: {
        Origin: origin,
        ...(cookie ? { Cookie: cookie } : {}),
        ...(body && !(body instanceof FormData)
          ? { "Content-Type": "application/json" }
          : {}),
        ...(key ? { "Idempotency-Key": key } : {}),
      },
      ...(body
        ? { body: body instanceof FormData ? body : JSON.stringify(body) }
        : {}),
    });
  } catch {
    report.failures.push({
      phase,
      operation: path.replace(/\d+/g, ":id"),
      transport: true,
    });
    throw new Error("Local workload transport failed");
  }
  const bytes = new Uint8Array(await response.arrayBuffer());
  const operation = `${method} ${path.replace(/\d+/g, ":id")}`;
  count(`${operation} latencyMs`, performance.now() - start);
  count(`${operation} uncompressedBytes`, bytes.length);
  if (
    response.status !== expected &&
    !(expected === 200 && response.status === 201)
  ) {
    const code = JSON.parse(new TextDecoder().decode(bytes)).code;
    report.failures.push({ phase, operation, status: response.status, code });
    throw new Error(`Workload ${operation}: ${response.status} ${code}`);
  }
  const data =
    bytes.length && response.headers.get("content-type")?.includes("json")
      ? JSON.parse(new TextDecoder().decode(bytes))
      : null;
  return {
    data,
    cookie: response.headers.get("set-cookie")?.split(";")[0] ?? cookie,
  };
}
let admin = "",
  tv = "",
  id,
  A,
  E;
const people = [];
const snapshot = async () =>
  (await request(admin, `${A}/snapshot`)).data.publicState;
const command = async (path, body = {}) =>
  (
    await request(
      admin,
      `${A}/${path}`,
      "POST",
      { expectedStateVersion: (await snapshot()).stateVersion, ...body },
      randomUUID(),
    )
  ).data;
async function login(code, pin) {
  return (
    await request("", "/api/auth/login", "POST", { accessCode: code, pin })
  ).cookie;
}
async function stream(cookie, refresh = false) {
  const controller = new AbortController();
  const row = {
    controller,
    cookie,
    revoked: false,
    closed: false,
    events: 0,
    error: false,
  };
  const response = await fetch(`${base}${E}/events`, {
    headers: { Cookie: cookie },
    signal: AbortSignal.any([controller.signal, stopped.signal]),
  });
  assert.equal(response.status, 200);
  let ready;
  const first = new Promise((resolve) => {
    ready = resolve;
  });
  const source = new EventTarget();
  source.close = () => controller.abort();
  const reads = [null, null];
  let fetching = false;
  const sync = refresh
    ? new EditionSynchronization({
        editionId: id,
        source: () => source,
        reads: () =>
          reads.map((versions) => ({ versions, fetching, failed: row.error })),
        active: () => true,
        status: () => {},
        revoke: () => {},
        refresh: () => {
          row.pending = (async () => {
            fetching = true;
            try {
              const values = await Promise.all([
                request(cookie, `${E}/snapshot`),
                request(cookie, `${E}/me`),
              ]);
              values.forEach((value, n) => {
                reads[n] = versionsOf(value.data);
              });
            } finally {
              fetching = false;
            }
          })().catch(() => {
            row.error = true;
          });
          return row.pending;
        },
      })
    : undefined;
  row.done = (async () => {
    let buffer = "";
    try {
      for await (const bytes of response.body) {
        buffer += new TextDecoder().decode(bytes);
        let end = buffer.indexOf("\n\n");
        while (end !== -1) {
          const event = buffer.slice(0, end);
          buffer = buffer.slice(end + 2);
          end = buffer.indexOf("\n\n");
          const type = event.match(/^event: (.+)$/m)?.[1];
          const data = event.match(/^data: (.+)$/m)?.[1];
          if (type && data)
            source.dispatchEvent(new MessageEvent(type, { data }));
          if (event.includes("event: heartbeat")) ready();
          if (event.includes("event: session.revoked")) {
            row.revoked = true;
            row.revokedAt = performance.now();
            report.sse.revoked++;
          }
          if (event.includes("event: state.changed")) {
            row.events++;
            report.sse.events++;
          }
        }
      }
    } catch {
      if (!controller.signal.aborted) row.error = true;
    } finally {
      sync?.stop();
      row.closed = true;
    }
  })();
  let openingTimeout;
  try {
    await Promise.race([
      first,
      new Promise((_, reject) => {
        openingTimeout = setTimeout(() => {
          controller.abort();
          reject(new Error("SSE opening timeout"));
        }, 10000);
      }),
    ]);
  } finally {
    clearTimeout(openingTimeout);
  }
  streams.push(row);
  return row;
}
async function endPhase(name) {
  for (const s of streams) await s.pending;
  report.phases[name] = {
    http: Object.fromEntries(
      Object.entries(samples).map(([key, values]) => [key, summary(values)]),
    ),
    server: await ipc("metrics", "metrics"),
  };
  samples = {};
  await ipc("reset", "reset");
}
async function browserPage(role, cookie, route) {
  const context = await browser.newContext({
    ignoreHTTPSErrors: true,
    viewport: { width: role === "participant" ? 390 : 1440, height: 844 },
  });
  // Cookies below are issued by normal login HTTP responses, never fabricated.
  const [name, value] = cookie.split("=");
  await context.addCookies([
    {
      name,
      value,
      url: origin,
      httpOnly: true,
      secure: true,
      sameSite: "Strict",
    },
  ]);
  const page = await context.newPage();
  page.on("request", (req) => {
    const url = new URL(req.url());
    if (url.pathname.startsWith("/api/")) {
      const key = `${phase} ${role} ${req.method()} ${url.pathname.replace(/\d+/g, ":id")}`;
      report.browserRequests[key] = (report.browserRequests[key] ?? 0) + 1;
    }
  });
  page.on("pageerror", () => report.browserErrors.push({ phase, role }));
  await page.goto(`${origin}${route}`, { waitUntil: "domcontentloaded" });
  pages.push({ role, context, page });
  return page;
}
async function waitFor(predicate, label, ms = 15000) {
  const until = performance.now() + ms;
  while (performance.now() < until) {
    if (await predicate()) return;
    await sleep(25);
  }
  throw new Error(`Timed out waiting for ${label}`);
}
async function projections() {
  const values = [];
  for (const path of [
    `${E}/snapshot`,
    `${A}/snapshot`,
    `${E}/broadcast`,
    `${A}/reconciliation`,
  ])
    values.push((await request(admin, path)).data);
  for (const p of people)
    values.push((await request(p.cookie, `${E}/me`)).data);
  return JSON.parse(
    JSON.stringify(values, (key, value) =>
      key === "serverTime" ? undefined : value,
    ),
  );
}
async function cycle(index, visible = false) {
  const m = (await snapshot()).nextMatch;
  assert.ok(m);
  assert.equal(m.a.kind, "participant");
  assert.equal(m.b.kind, "participant");
  const M = `matches/${m.id}`;
  await command(`${M}/present`);
  await sleep(200);
  await command(`${M}/open-betting`);
  await sleep(200);
  await Promise.all(
    people.map(async (p, n) => {
      // Racing participants can only select themselves in their own match.
      const selectedParticipantId = [
        m.a.participantId,
        m.b.participantId,
      ].includes(p.id)
        ? p.id
        : n % 2
          ? m.b.participantId
          : m.a.participantId;
      const body = {
          selectedParticipantId,
          amount: "10",
          powerFactor: index === 0 ? 2 : index === 1 ? 3 : 1,
        },
        key = randomUUID();
      const result = (
        await request(p.cookie, `${E}/matches/${m.id}/bets`, "POST", body, key)
      ).data;
      if (n === 0)
        assert.deepEqual(
          (
            await request(
              p.cookie,
              `${E}/matches/${m.id}/bets`,
              "POST",
              body,
              key,
            )
          ).data,
          result,
        );
    }),
  );
  await request(
    admin,
    `${A}/matches/${m.id}/close-betting`,
    "POST",
    { expectedState: "betting_open" },
    randomUUID(),
  );
  await command(`${M}/start-attempt`, { expectedState: "betting_closed" });
  const running = (await snapshot()).currentMatch;
  await sleep(
    Math.max(0, Date.parse(running.attempt.startsAt) - Date.now() + 80),
  );
  await command(`${M}/provisional-result`, {
    kind: "physical",
    winnerId: m.a.participantId,
    expectedAttemptId: running.attempt.id,
    observedFinishMs: 50,
    timingMethod: "stopwatch",
  });
  const provisional = (await snapshot()).currentMatch;
  const body = {
    expectedStateVersion: (await snapshot()).stateVersion,
    expectedRevision: provisional.result.revisionNumber ?? 0,
    expectedWinnerId: m.a.participantId,
    expectedAttemptId: running.attempt.id,
  };
  const key = randomUUID();
  const receipt = (await request(admin, `${A}/${M}/settle`, "POST", body, key))
    .data;
  assert.deepEqual(
    (await request(admin, `${A}/${M}/settle`, "POST", body, key)).data,
    receipt,
  );
  if (index === 0) {
    await command(`${M}/rollback`, {
      targetRevisionId: receipt.result.revision.revisionId,
      reason: "Synthetic local correction",
      confirm: true,
    });
    const correction = (await snapshot()).currentMatch;
    await command(`${M}/settle`, {
      expectedRevision: correction.result.revisionNumber,
      expectedWinnerId: m.a.participantId,
      expectedAttemptId: running.attempt.id,
    });
  }
  if (visible) {
    // committedAt comes from the persisted receipt; include time until DOM renders.
    const started = Date.parse(receipt.committedAt);
    const name = `Synthetic ${String(m.a.participantId).padStart(2, "0")}`;
    const participant = pages.find((p) => p.role === "participant").page;
    const television = pages.find((p) => p.role === "tv").page;
    await waitFor(
      async () =>
        (await participant
          .locator(".latest-winner-name")
          .textContent()
          .catch(() => "")) === name,
      "participant winner",
    );
    report.convergence.push({ role: "participant", ms: Date.now() - started });
    await waitFor(
      async () =>
        (
          await television
            .locator(".tv-victory")
            .textContent()
            .catch(() => "")
        ).includes(name),
      "TV winner",
    );
    report.convergence.push({ role: "tv", ms: Date.now() - started });
  }
  await sleep(200);
}
try {
  await owner.query(
    "DROP SCHEMA public CASCADE; DROP SCHEMA IF EXISTS drizzle CASCADE; CREATE SCHEMA public",
  );
  await migrate(drizzle(owner), { migrationsFolder: "apps/server/drizzle" });
  const runtimePassword = randomBytes(24).toString("hex");
  await owner.query(
    "DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='derby_perf_runtime') THEN CREATE ROLE derby_perf_runtime LOGIN; END IF; END $$",
  );
  // Generated hex only; no user-controlled SQL interpolation.
  await owner.query(
    `ALTER ROLE derby_perf_runtime PASSWORD '${runtimePassword}'`,
  );
  await owner.query(
    (await readFile("scripts/runtime-grants.sql", "utf8")).replaceAll(
      "derby_runtime",
      "derby_perf_runtime",
    ),
  );
  const hash = await new CredentialHasher(settings.AUTH_PEPPER).hash(
    "fictional-admin-secret-123",
  );
  await owner.query(
    "INSERT INTO accounts(access_code_digest,pin_hash,role) VALUES($1,$2,'admin')",
    [accessCodeDigest("ABCDEFGHJK", settings.AUTH_HMAC_KEY), hash],
  );
  const runtime = new URL(database);
  runtime.username = "derby_perf_runtime";
  runtime.password = runtimePassword;
  server = fork("scripts/performance/server.mjs", [], {
    env: {
      ...process.env,
      ...settings,
      NODE_ENV: "production",
      HOST: "127.0.0.1",
      PORT: String(port),
      PHOTO_STORAGE_DIR: directory,
      DATABASE_URL: runtime.toString(),
    },
    stdio: ["ignore", "ignore", "ignore", "ipc"],
  });
  server.on("message", (event) => {
    childMessages = childMessages.filter((handler) => !handler(event));
  });
  await Promise.race([
    once(server, "message"),
    once(server, "exit").then(() => {
      throw new Error("Diagnostic server exited before startup");
    }),
    sleep(10000).then(() => {
      throw new Error("Server startup timeout");
    }),
  ]);
  admin = await login("ABCDEFGHJK", "fictional-admin-secret-123");
  id = (
    await request(
      admin,
      "/api/admin/editions",
      "POST",
      { year: 2098, title: "Synthetic local performance" },
      randomUUID(),
    )
  ).data.result.editionId;
  A = `/api/admin/editions/${id}`;
  E = `/api/editions/${id}`;
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ";
  for (let i = 0; i < 25; i++) {
    const code = `PERFTEST${alphabet[Math.floor(i / alphabet.length)]}${alphabet[i % alphabet.length]}`;
    const p = (
      await request(admin, "/api/admin/participants", "POST", {
        defaultDisplayName: `Synthetic ${String(i + 1).padStart(2, "0")}`,
        defaultNickname: null,
        accessCode: code,
        pin: "000042",
      })
    ).data;
    await command("participants", {
      participantId: p.id,
      canRace: true,
      canBet: true,
      initialRating: "1500.000000000000",
      ratingSource: "new_default",
      ratingSourceEditionId: null,
    });
    people.push({
      id: p.id,
      accountId: p.account.id,
      cookie: await login(code, "000042"),
    });
  }
  tv = (
    await request("", "/api/auth/family-login", "POST", {
      editionId: id,
      accessKey: settings.FAMILY_ACCESS_KEY,
    })
  ).cookie;
  for (const path of ["bracket/generate", "bracket/confirm", "start"])
    await command(path);
  console.log("Synthetic tournament started; building 20 settled races");
  for (let i = 0; i < 20; i++) {
    await cycle(i);
    if (i % 5 === 4) console.log(`${i + 1} races settled`);
  }
  assert.equal((await request(admin, `${A}/reconciliation`)).data.ok, true);
  const counts = await owner.query(
    "SELECT (SELECT count(*)::int FROM bets) bets,(SELECT count(*)::int FROM wallet_transactions) ledger,(SELECT count(*)::int FROM settlement_revisions) revisions",
  );
  report.dataset = counts.rows[0];
  report.database = (
    await owner.query(
      "SELECT version() version, current_setting('max_connections') max_connections",
    )
  ).rows[0];
  await owner.query("ANALYZE");
  report.plans = [];
  for (const [operation, sql] of [
    [
      "latest-revisions",
      "SELECT match_id,max(revision_number)::int n FROM settlement_revisions WHERE match_id=ANY($1::int[]) GROUP BY match_id",
    ],
    [
      "ledger-reconciliation",
      "SELECT * FROM wallet_transactions WHERE edition_id=$1 ORDER BY id",
    ],
  ]) {
    const values =
      operation === "latest-revisions"
        ? [
            (await owner.query("SELECT id FROM matches ORDER BY id")).rows.map(
              (r) => r.id,
            ),
          ]
        : [id];
    const plan = (
      await owner.query(
        `EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ${sql}`,
        values,
      )
    ).rows[0]["QUERY PLAN"][0];
    const safeNode = (p) => ({
      type: p["Node Type"],
      relation: p["Relation Name"],
      index: p["Index Name"],
      rows: p["Actual Rows"],
      sharedHits: p["Shared Hit Blocks"],
      children: p.Plans?.map(safeNode),
    });
    report.plans.push({
      operation,
      planningMs: plan["Planning Time"],
      executionMs: plan["Execution Time"],
      plan: safeNode(plan.Plan),
    });
  }
  for (const [cookie, path] of [
    [tv, `${E}/me`],
    [people[0].cookie, `${A}/snapshot`],
  ]) {
    const rejection = await request(
      cookie,
      path,
      "GET",
      undefined,
      undefined,
      403,
    );
    report.expectedRejections.push({
      operation: "role boundary",
      status: 403,
      code: rejection.data.code,
    });
  }
  await endPhase("setup");
  phase = "read-comparison";
  // Fixed late-history fixture shared by both builds (optional pg_dump snapshot).
  for (let repeat = 0; repeat < 3; repeat++) {
    for (let turn = 0; turn < 6; turn++) {
      await Promise.all(people.map((p) => request(p.cookie, `${E}/snapshot`)));
      await Promise.all(people.map((p) => request(p.cookie, `${E}/me`)));
      await Promise.all([
        request(admin, `${A}/snapshot`),
        request(tv, `${E}/broadcast`),
      ]);
      await sleep(200);
    }
    await endPhase(`reads-${repeat + 1}`);
  }
  // TLS only for browser Secure cookies, no machine trust or global TLS override.
  const key = join(directory, "tls.key"),
    cert = join(directory, "tls.crt");
  execFileSync(
    "openssl",
    [
      "req",
      "-x509",
      "-newkey",
      "rsa:2048",
      "-nodes",
      "-keyout",
      key,
      "-out",
      cert,
      "-days",
      "1",
      "-subj",
      "/CN=localhost",
      "-addext",
      "subjectAltName=DNS:localhost",
    ],
    { stdio: "ignore" },
  );
  proxy = https.createServer(
    { key: await readFile(key), cert: await readFile(cert) },
    (req, res) => {
      const upstream = http.request(
        {
          host: "127.0.0.1",
          port,
          path: req.url,
          method: req.method,
          headers: req.headers,
        },
        (reply) => {
          res.writeHead(reply.statusCode, reply.headers);
          reply.pipe(res);
        },
      );
      upstream.on("error", () => {
        if (!res.headersSent) res.writeHead(502);
        res.end();
      });
      res.on("close", () => upstream.destroy());
      req.pipe(upstream);
    },
  );
  proxy.on("connection", (socket) => {
    sockets.add(socket);
    socket.once("close", () => sockets.delete(socket));
  });
  await new Promise((resolve) => proxy.listen(tlsPort, "localhost", resolve));
  browser = await chromium.launch();
  phase = "browser-open";
  const participant = await browserPage(
    "participant",
    people[0].cookie,
    `/?edition=${id}`,
  );
  await browserPage("admin", admin, `/admin?edition=${id}&view=control`);
  await browserPage("tv", tv, "/tv");
  await waitFor(
    async () =>
      participant
        .getByRole("button", { name: "Pronosticar", exact: true })
        .isVisible(),
    "participant workspace",
  );
  await sleep(1000);
  // 25 HTTP sessions + 22 extra device streams + 3 independent browser surfaces.
  await Promise.all(people.map((p) => stream(p.cookie, true)));
  await Promise.all(people.slice(0, 22).map((p) => stream(p.cookie)));
  await waitFor(
    async () => (await ipc("metrics", "metrics")).activeSse === 50,
    "50 SSE",
  );
  await endPhase("browser-open-and-50-sse");
  phase = "browser-navigation";
  for (const name of [
    "Pronosticar",
    "Mi saldo",
    "Clasificación",
    "Perfil",
    "Torneo",
  ]) {
    await participant.getByRole("button", { name, exact: true }).click();
    await sleep(350);
  }
  await sleep(500);
  await endPhase("browser-navigation");
  const compareSignal = process.env.PERF_COMPARE_SIGNAL;
  if (compareSignal) {
    const before = await projections();
    // Keep the exact database, identities and sessions in memory while the owner
    // builds the candidate. No dump or authentication material is written.
    await mkdir(join(output, ".."), { recursive: true });
    await writeFile(output, `${JSON.stringify(report, null, 2)}\n`);
    console.log(
      "Baseline ready. Build candidate, then create PERF_COMPARE_SIGNAL file.",
    );
    while (
      !(await access(compareSignal).then(
        () => true,
        () => false,
      ))
    )
      await sleep(1000);
    for (const s of streams) s.controller.abort();
    await Promise.all(streams.map((s) => s.done));
    await browser.close();
    pages.length = 0;
    const ended = once(server, "exit");
    server.send("stop");
    await ended;
    server = fork("scripts/performance/server.mjs", [], {
      env: {
        ...process.env,
        ...settings,
        NODE_ENV: "production",
        HOST: "127.0.0.1",
        PORT: String(port),
        PHOTO_STORAGE_DIR: directory,
        DATABASE_URL: runtime.toString(),
      },
      stdio: ["ignore", "ignore", "ignore", "ipc"],
    });
    server.on("message", (event) => {
      childMessages = childMessages.filter((handler) => !handler(event));
    });
    await once(server, "message");
    assert.deepEqual(await projections(), before);
    report.equivalence = {
      projections: 29,
      equal: true,
      excludedFields: ["serverTime"],
    };
    await ipc("reset", "reset");
    phase = "optimized-reads";
    samples = {};
    for (let repeat = 0; repeat < 3; repeat++) {
      for (let turn = 0; turn < 6; turn++) {
        await Promise.all(
          people.map((p) => request(p.cookie, `${E}/snapshot`)),
        );
        await Promise.all(people.map((p) => request(p.cookie, `${E}/me`)));
        await Promise.all([
          request(admin, `${A}/snapshot`),
          request(tv, `${E}/broadcast`),
        ]);
        await sleep(200);
      }
      await endPhase(`optimized-reads-${repeat + 1}`);
    }
    browser = await chromium.launch();
    phase = "optimized-browser-open";
    await browserPage("participant", people[0].cookie, `/?edition=${id}`);
    await browserPage("admin", admin, `/admin?edition=${id}&view=control`);
    await browserPage("tv", tv, "/tv");
    await sleep(1000);
    await Promise.all(people.map((p) => stream(p.cookie, true)));
    await Promise.all(people.slice(0, 22).map((p) => stream(p.cookie)));
    await waitFor(
      async () => (await ipc("metrics", "metrics")).activeSse === 50,
      "candidate 50 SSE",
    );
    await endPhase("optimized-browser-open-and-50-sse");
    const candidateParticipant = pages.find(
      (p) => p.role === "participant",
    ).page;
    phase = "optimized-browser-navigation";
    for (const name of [
      "Pronosticar",
      "Mi saldo",
      "Clasificación",
      "Perfil",
      "Torneo",
    ]) {
      await candidateParticipant
        .getByRole("button", { name, exact: true })
        .click();
      await sleep(350);
    }
    await sleep(500);
    await endPhase("optimized-browser-navigation");
  }
  const currentParticipant = pages.find((p) => p.role === "participant").page;
  phase = "live-cycles";
  const liveStart = performance.now();
  let tick = 0;
  for (let i = 20; i < 24; i++) {
    await cycle(i, true);
    console.log(`${i + 1} races settled with 50 SSE`);
    const until = liveStart + ((i - 19) / 4) * soakSeconds * 1000;
    while (performance.now() < until) {
      const p = people[tick % people.length];
      await request(p.cookie, tick % 2 ? `${E}/snapshot` : `${E}/me`);
      if (tick % 12 === 0) {
        await request(admin, `${A}/snapshot`);
        console.log(
          `Normal workload ${Math.round((performance.now() - liveStart) / 1000)}s`,
        );
      }
      await sleep(Math.min(5000, Math.max(0, until - performance.now())));
      tick++;
    }
  }
  report.workload.actualLiveSeconds = (performance.now() - liveStart) / 1000;
  await endPhase("live-cycles");
  phase = "recovery";
  const group = streams.filter((s) => !s.controller.signal.aborted).slice(0, 7);
  for (const s of group) s.controller.abort();
  await Promise.all(group.map((s) => s.done));
  for (const p of people.slice(0, 7)) {
    await stream(p.cookie, true);
    report.sse.reconnects++;
  }
  // Read interruption, offline transport, foreground and online recovery in Chromium.
  await currentParticipant.context().setOffline(true);
  await sleep(500);
  await currentParticipant.context().setOffline(false);
  const background = await currentParticipant.context().newPage();
  await background.goto("about:blank");
  await sleep(500);
  report.backgroundVisibility = await currentParticipant.evaluate(
    () => document.visibilityState,
  );
  await currentParticipant.bringToFront();
  await background.close();
  await currentParticipant.evaluate(() => {
    const c = new AbortController();
    void fetch("/api/editions", { signal: c.signal }).catch(() => {});
    c.abort();
  });
  await command("pause", { reason: "Synthetic recovery check" });
  await waitFor(
    async () =>
      (
        await currentParticipant.locator(".participant-status").textContent()
      ).includes("Pausado"),
    "foreground recovery",
  );
  await command("resume");
  await waitFor(
    async () =>
      !(
        await currentParticipant.locator(".participant-status").textContent()
      ).includes("Pausado"),
    "final recovery",
  );
  for (const row of streams) await row.pending;
  const revokedStream = streams.find(
    (s) => !s.controller.signal.aborted && s.cookie === people[24].cookie,
  );
  const revokedStarted = performance.now();
  await request(
    admin,
    `/api/admin/accounts/${people[24].accountId}/revoke-sessions`,
    "POST",
  );
  await waitFor(() => revokedStream.revoked, "heartbeat revocation", 18000);
  report.sse.revocationMs = revokedStream.revokedAt - revokedStarted;
  const denied = await request(
    people[24].cookie,
    `${E}/me`,
    "GET",
    undefined,
    undefined,
    401,
  );
  report.expectedRejections.push({
    operation: "revoked private read",
    status: 401,
    code: denied.data.code,
  });
  // Stop simulated refreshes before logout, then verify browser SSE disposal.
  for (const s of streams) s.controller.abort();
  await Promise.all(streams.map((s) => s.done));
  await currentParticipant
    .getByRole("button", { name: "Cerrar sesión", exact: true })
    .click();
  await waitFor(
    async () => (await ipc("metrics", "metrics")).activeSse === 2,
    "logout SSE cleanup",
  );
  await endPhase("recovery");
  phase = "media";
  const image = await sharp({
    create: { width: 1800, height: 1800, channels: 3, background: "#37524b" },
  })
    .jpeg()
    .toBuffer();
  const form = new FormData();
  form.append("crop", JSON.stringify({ x: 0, y: 0, size: 1800 }));
  form.append(
    "photo",
    new Blob([image], { type: "image/jpeg" }),
    "synthetic.jpg",
  );
  await request(
    people[1].cookie,
    `/api/participants/${people[1].id}/photo`,
    "POST",
    form,
  );
  await endPhase("media");
  assert.equal((await request(admin, `${A}/reconciliation`)).data.ok, true);
  await command("close");
  assert.equal((await snapshot()).edition.status, "completed");
  report.correctness = (
    await owner.query(
      "SELECT (SELECT count(*)::int FROM wallets) wallets,(SELECT count(*)::int FROM wallet_transactions WHERE kind='initial_credit') initial_credits,(SELECT count(*)::int FROM wallets WHERE committed_balance<>0) nonzero_reservations,(SELECT count(*)::int FROM bets) bets,(SELECT count(*)::int FROM wallet_transactions) ledger",
    )
  ).rows[0];
  for (const s of streams) s.controller.abort();
  await Promise.all(streams.map((s) => s.done));
  for (const p of pages) await p.context.close();
  await waitFor(
    async () => (await ipc("metrics", "metrics")).activeSse === 0,
    "all SSE cleanup",
  );
  await sleep(1500);
  report.final = await ipc("metrics", "metrics");
  report.convergenceSummary = Object.fromEntries(
    ["participant", "tv"].map((role) => [
      role,
      summary(
        report.convergence.filter((v) => v.role === role).map((v) => v.ms),
      ),
    ]),
  );
  report.sse.streamErrors = streams.filter((s) => s.error).length;
  assert.equal(report.sse.streamErrors, 0);
  assert.equal(report.browserErrors.length, 0);
  console.log("Performance rehearsal completed; results written locally");
} catch (error) {
  report.error =
    error instanceof Error ? error.message : "Local rehearsal failed";
  process.exitCode = 1;
  console.error(report.error);
} finally {
  clearInterval(generatorTimer);
  report.generator = {
    cpuPercent: summary(generatorSamples.map((s) => s.cpuPercent)),
    rss: summary(generatorSamples.map((s) => s.rss)),
  };
  for (const s of streams) s.controller.abort();
  await browser?.close();
  for (const socket of sockets) socket.destroy();
  if (proxy) await new Promise((resolve) => proxy.close(resolve));
  if (server?.connected) {
    const exited = once(server, "exit");
    server.send("stop");
    const timeout = setTimeout(() => server.kill("SIGKILL"), 5000);
    await exited;
    clearTimeout(timeout);
  }
  await owner.end();
  await rm(directory, { recursive: true, force: true });
  await mkdir(join(output, ".."), { recursive: true });
  await writeFile(output, `${JSON.stringify(report, null, 2)}\n`);
}
