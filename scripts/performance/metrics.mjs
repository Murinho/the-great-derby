// Local diagnostics only: bounded numeric samples, never SQL, values or bodies.
export function summary(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const percentile = (p) =>
    sorted[Math.max(0, Math.ceil(sorted.length * p) - 1)] ?? 0;
  return {
    n: sorted.length,
    mean: values.reduce((a, b) => a + b, 0) / (values.length || 1),
    p50: percentile(0.5),
    p95: percentile(0.95),
    p99: percentile(0.99),
    max: sorted.at(-1) ?? 0,
  };
}
export function localDatabase(value) {
  const url = new URL(value);
  if (
    !["postgres:", "postgresql:"].includes(url.protocol) ||
    !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) ||
    !/^\/[a-z0-9_]+_test$/.test(url.pathname) ||
    url.search ||
    url.hash
  )
    throw new Error(
      "Performance harness requires a loopback disposable *_test database without URL options",
    );
  return url;
}
