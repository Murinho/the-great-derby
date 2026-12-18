import type { ServerResponse } from "node:http";

/** No pending application queue. A single backpressured write closes the client;
 * destroy its socket to avoid retaining an undrained buffer at shutdown. */
export function writeSse(
  raw: Pick<ServerResponse, "writableLength" | "write" | "destroy">,
  event: string,
  value: unknown,
  close: () => void,
) {
  if (
    raw.writableLength > 65536 ||
    !raw.write(`event: ${event}\ndata: ${JSON.stringify(value)}\n\n`)
  ) {
    close();
    raw.destroy();
    return false;
  }
  return true;
}
