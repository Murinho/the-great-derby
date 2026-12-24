import { AsyncLocalStorage } from "node:async_hooks";
import { monitorEventLoopDelay, performance } from "node:perf_hooks";
import { Writable } from "node:stream";
import pg from "pg";
import { buildApp } from "../../apps/server/dist/app.js";
import { parseAuthSettings } from "../../apps/server/dist/auth/security.js";
import { AuthService } from "../../apps/server/dist/auth/service.js";
import { parseConfig } from "../../apps/server/dist/config.js";
import { checkDatabaseSchema } from "../../apps/server/dist/db/readiness.js";
import { localDatabase, summary } from "./metrics.mjs";

localDatabase(process.env.DATABASE_URL);
const context = new AsyncLocalStorage();
const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL,
  max: 5,
  connectionTimeoutMillis: 1000,
  query_timeout: 1000,
  statement_timeout: 1000,
});
let routes = {},
  resources = [],
  activeSse = 0,
  openedSse = 0,
  acquireErrors = 0,
  sseQueries = 0,
  sseDbMs = 0,
  sseTransactions = [],
  sseAcquisition = [],
  sseQueryCounts = [];
const sample = (array, value) => {
  if (array.length < 20000) array.push(value);
};
const connect = pool.connect.bind(pool);
pool.connect = (callback) => {
  const started = performance.now(),
    operation = context.getStore();
  const done = (error, client, release) => {
    if (error) acquireErrors++;
    if (operation) sample(operation.acquire, performance.now() - started);
    if (operation?.stream) sample(sseAcquisition, performance.now() - started);
    callback(error, client, release);
  };
  if (callback) return connect(done);
  return new Promise((resolve, reject) =>
    connect((error, client) => {
      if (error) acquireErrors++;
      if (operation) sample(operation.acquire, performance.now() - started);
      if (operation?.stream)
        sample(sseAcquisition, performance.now() - started);
      if (error) reject(error);
      else resolve(client);
    }),
  );
};
pool.on("connect", (client) => {
  const query = client.query.bind(client);
  let transactionStarted;
  client.query = (...args) => {
    const started = performance.now(),
      operation = context.getStore();
    const text = typeof args[0] === "string" ? args[0] : args[0]?.text;
    const finish = () => {
      if (operation) {
        operation.queries++;
        operation.dbMs += performance.now() - started;
        if (operation.stream) {
          sseQueries++;
          sseDbMs += performance.now() - started;
        }
        if (
          text?.startsWith("SELECT * FROM editions") &&
          text.endsWith(" FOR UPDATE")
        )
          sample(operation.editionLockMs, performance.now() - started);
      }
      if (text?.startsWith("BEGIN")) {
        transactionStarted = started;
        if (operation) operation.transactionQueries = 1;
      } else if (operation) operation.transactionQueries++;
      if (
        (text === "COMMIT" || text === "ROLLBACK") &&
        transactionStarted !== undefined
      ) {
        if (operation)
          sample(
            operation.transactions,
            performance.now() - transactionStarted,
          );
        if (operation?.stream) {
          sample(sseTransactions, performance.now() - transactionStarted);
          sample(sseQueryCounts, operation.transactionQueries);
        }
        transactionStarted = undefined;
      }
    };
    const last = args.length - 1;
    if (typeof args[last] === "function") {
      const callback = args[last];
      args[last] = (...values) => {
        finish();
        callback(...values);
      };
      return query(...args);
    }
    return query(...args).finally(finish);
  };
});
pool.on("error", () => {
  acquireErrors++;
});
const delay = monitorEventLoopDelay({ resolution: 20 });
delay.enable();
let cpu = process.cpuUsage(),
  time = performance.now();
const sampleResources = () => {
  const now = performance.now(),
    nextCpu = process.cpuUsage(),
    memory = process.memoryUsage();
  const row = {
    elapsedMs: now,
    cpuPercent:
      ((nextCpu.user - cpu.user + nextCpu.system - cpu.system) /
        1000 /
        (now - time)) *
      100,
    rss: memory.rss,
    heap: memory.heapUsed,
    poolTotal: pool.totalCount,
    poolIdle: pool.idleCount,
    poolWaiting: pool.waitingCount,
    activeSse,
  };
  sample(resources, row);
  cpu = nextCpu;
  time = now;
};
const auth = new AuthService(pool, parseAuthSettings(process.env));
await auth.initialize();
const app = buildApp(
  parseConfig(process.env),
  () => checkDatabaseSchema(pool),
  () => pool.end(),
  undefined,
  auth,
  new Writable({
    write(_chunk, _encoding, done) {
      done();
    },
  }),
);
// Preserve production Pino serialization, discard its routine output locally.
await checkDatabaseSchema(pool);
app.addHook("onRequest", (req, reply, done) => {
  const operation = {
    queries: 0,
    dbMs: 0,
    acquire: [],
    transactions: [],
    editionLockMs: [],
    stream: req.routeOptions.url?.endsWith("/events"),
    started: performance.now(),
  };
  req.performanceOperation = operation;
  if (req.routeOptions.url?.endsWith("/events")) {
    activeSse++;
    openedSse++;
    reply.raw.once("close", () => {
      activeSse--;
    });
  }
  context.run(operation, done);
});
app.addHook("onResponse", async (req, reply) => {
  if (req.routeOptions.url?.endsWith("/events")) return;
  const key = `${req.method} ${req.routeOptions.url ?? "unmatched"} ${reply.statusCode}`;
  routes[key] ??= {
    latency: [],
    queries: [],
    dbMs: [],
    acquire: [],
    transactions: [],
    editionLockMs: [],
  };
  const row = routes[key];
  const op = req.performanceOperation;
  sample(row.latency, performance.now() - op.started);
  sample(row.queries, op.queries);
  sample(row.dbMs, op.dbMs);
  for (const v of op.acquire) sample(row.acquire, v);
  for (const v of op.transactions) sample(row.transactions, v);
  for (const v of op.editionLockMs) sample(row.editionLockMs, v);
});
const timer = setInterval(sampleResources, 250);
await app.listen({ host: "127.0.0.1", port: Number(process.env.PORT) });
process.send?.({ ready: true });
process.on("message", async (message) => {
  if (message === "metrics") {
    sampleResources();
    process.send?.({
      metrics: {
        routes: Object.fromEntries(
          Object.entries(routes).map(([key, row]) => [
            key,
            Object.fromEntries(
              Object.entries(row).map(([k, v]) => [k, summary(v)]),
            ),
          ]),
        ),
        resources,
        activeSse,
        openedSse,
        activeResources: process.getActiveResourcesInfo().reduce((a, name) => {
          a[name] = (a[name] ?? 0) + 1;
          return a;
        }, {}),
        sse: {
          queries: sseQueries,
          dbMs: sseDbMs,
          transactions: summary(sseTransactions),
          acquisition: summary(sseAcquisition),
          queriesPerRevalidation: summary(sseQueryCounts),
        },
        acquireErrors,
        eventLoopMs: {
          p95: delay.percentile(95) / 1e6,
          p99: delay.percentile(99) / 1e6,
          max: delay.max / 1e6,
        },
      },
    });
  } else if (message === "reset") {
    routes = {};
    resources = [];
    openedSse = 0;
    acquireErrors = 0;
    sseQueries = 0;
    sseDbMs = 0;
    sseTransactions = [];
    sseAcquisition = [];
    sseQueryCounts = [];
    delay.reset();
    process.send?.({ reset: true });
  } else if (message === "stop") {
    clearInterval(timer);
    delay.disable();
    await app.close();
    process.disconnect();
  }
});
