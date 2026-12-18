import { expect, test, vi } from "vitest";
import { writeSse } from "../apps/server/src/editions/sse.js";

test("bounded SSE writes disconnect slow clients without retaining a queue", () => {
  for (const [length, writable] of [
    [65537, true],
    [0, false],
  ] as const) {
    const raw = {
        writableLength: length,
        write: vi.fn(() => writable),
        destroy: vi.fn(),
      },
      close = vi.fn();
    expect(
      writeSse(
        raw as unknown as Parameters<typeof writeSse>[0],
        "heartbeat",
        { editionId: 1 },
        close,
      ),
    ).toBe(false);
    expect(close).toHaveBeenCalledOnce();
    expect(raw.destroy).toHaveBeenCalledOnce();
    if (length > 65536) expect(raw.write).not.toHaveBeenCalled();
  }
});
test("SSE emits only the supplied allowlisted version frame", () => {
  const raw = { writableLength: 0, write: vi.fn(() => true), destroy: vi.fn() },
    close = vi.fn();
  const state = {
    editionId: 1,
    stateVersion: "9007199254740993",
    sceneVersion: "7",
  };
  expect(
    writeSse(
      raw as unknown as Parameters<typeof writeSse>[0],
      "state.changed",
      state,
      close,
    ),
  ).toBe(true);
  expect(raw.write).toHaveBeenCalledWith(
    `event: state.changed\ndata: ${JSON.stringify(state)}\n\n`,
  );
  expect(close).not.toHaveBeenCalled();
});
