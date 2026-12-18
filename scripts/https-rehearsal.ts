/** Temporary local TLS proxy for WebKit Secure-cookie rehearsal. No configuration
 * or certificate is installed on the machine; terminate it after browser checks. */
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import http from "node:http";
import https from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";

const directory = await mkdtemp(join(tmpdir(), "derby-m07-tls-"));
const key = join(directory, "key.pem"),
  certificate = join(directory, "certificate.pem");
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
    certificate,
    "-days",
    "1",
    "-subj",
    "/CN=localhost",
    "-addext",
    "subjectAltName=DNS:localhost,IP:127.0.0.1",
  ],
  { stdio: "ignore" },
);
const sockets = new Set<import("node:net").Socket>();
const proxy = https.createServer(
  { key: await readFile(key), cert: await readFile(certificate) },
  (request, response) => {
    const upstream = http.request(
      {
        host: "127.0.0.1",
        port: 3100,
        path: request.url,
        method: request.method,
        headers: request.headers,
      },
      (reply) => {
        response.writeHead(reply.statusCode ?? 502, reply.headers);
        reply.pipe(response);
      },
    );
    upstream.on("error", () => {
      if (!response.headersSent) response.writeHead(502);
      response.end();
    });
    response.on("close", () => upstream.destroy());
    request.pipe(upstream);
  },
);
proxy.on("connection", (socket) => {
  sockets.add(socket);
  socket.on("close", () => sockets.delete(socket));
});
proxy.listen(3443, "localhost", () =>
  console.log("Local HTTPS rehearsal proxy ready"),
);
async function stop() {
  for (const socket of sockets) socket.destroy();
  proxy.close();
  await rm(directory, { recursive: true, force: true });
}
process.once("SIGTERM", () => void stop());
process.once("SIGINT", () => void stop());
