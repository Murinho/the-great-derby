// Reduce raw local numeric telemetry into reviewable, non-personal evidence.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { summary } from "./metrics.mjs";

const [input, output] = process.argv.slice(2);
if (!input || !output)
  throw new Error("Usage: summarize.mjs input.json output.json");
const report = JSON.parse(await readFile(input, "utf8"));
const resources = (rows) => {
  const fields = [
    "cpuPercent",
    "rss",
    "heap",
    "poolTotal",
    "poolIdle",
    "poolWaiting",
    "activeSse",
  ];
  const first = rows[0]?.elapsedMs ?? 0;
  const minutes = new Map();
  for (const row of rows) {
    const minute = Math.floor((row.elapsedMs - first) / 60000);
    if (!minutes.has(minute)) minutes.set(minute, []);
    minutes.get(minute).push(row);
  }
  return {
    samples: rows.length,
    durationSeconds: ((rows.at(-1)?.elapsedMs ?? first) - first) / 1000,
    first: rows[0],
    last: rows.at(-1),
    summary: Object.fromEntries(
      fields.map((key) => [key, summary(rows.map((r) => r[key]))]),
    ),
    minutes: [...minutes].map(([minute, window]) => ({
      minute,
      rssMean: summary(window.map((r) => r.rss)).mean,
      heapMean: summary(window.map((r) => r.heap)).mean,
      cpuMean: summary(window.map((r) => r.cpuPercent)).mean,
      waitingMax: Math.max(...window.map((r) => r.poolWaiting)),
      streamsMin: Math.min(...window.map((r) => r.activeSse)),
      streamsMax: Math.max(...window.map((r) => r.activeSse)),
    })),
  };
};
for (const phase of Object.values(report.phases)) {
  phase.server.resources = resources(phase.server.resources);
  phase.requestCount = Object.entries(phase.http)
    .filter(([key]) => key.endsWith(" latencyMs"))
    .reduce((n, [, value]) => n + value.n, 0);
}
if (report.final) report.final.resources = resources(report.final.resources);
await mkdir(dirname(output), { recursive: true });
await writeFile(output, `${JSON.stringify(report, null, 2)}\n`);
console.log("Wrote numeric performance evidence");
