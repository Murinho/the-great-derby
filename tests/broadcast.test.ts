import { expect, test } from "vitest";
import {
  BroadcastInput,
  BroadcastSceneData,
  BroadcastSnapshot,
} from "../packages/contracts/src/tournament.js";
import { visualBroadcast } from "./fixtures/broadcast.js";
import {
  presentationPhase,
  tvWealth,
} from "../apps/web/src/lib/presentation.js";

test("strict tagged commands reject unknown keys, invented scene and invalid versions", () => {
  const base = {
    command: "set_scene",
    expectedSceneVersion: "9007199254740993",
    scene: "bracket",
    matchId: null,
    attemptId: null,
    revisionId: null,
    participantId: null,
  };
  expect(BroadcastInput.safeParse(base).success).toBe(true);
  for (const change of [
    { scene: "neutral" },
    { mode: "manual" },
    { expectedSceneVersion: 9007199254740992 },
    { expectedSceneVersion: "01" },
    { expectedSceneVersion: "9223372036854775808" },
  ])
    expect(BroadcastInput.safeParse({ ...base, ...change }).success).toBe(
      false,
    );
  expect(
    BroadcastInput.safeParse({
      command: "replay",
      expectedSceneVersion: "1",
      revisionId: 1,
    }).success,
  ).toBe(false);
});
test("snapshot is scene-tagged, coherent and rejects private fields", () => {
  const s = visualBroadcast("leaderboard");
  expect(BroadcastSnapshot.safeParse(s).success).toBe(true);
  expect(BroadcastSnapshot.safeParse({ ...s, scene: "bracket" }).success).toBe(
    false,
  );
  expect(BroadcastSnapshot.safeParse({ ...s, stateVersion: "1" }).success).toBe(
    false,
  );
  expect(
    BroadcastSceneData.safeParse({ ...s.sceneData, activeBets: [] }).success,
  ).toBe(false);
  expect(
    BroadcastSceneData.safeParse({ scene: "victory", winner: { id: 1 } })
      .success,
  ).toBe(false);
});
test("presentation phases join current timeline and a corrected scene interrupts immediately", () => {
  expect(
    [0, 2499, 2500, 3999, 4000, 7799, 7800, 43999, 44000].map((t) =>
      presentationPhase("victory", t, false, 25),
    ),
  ).toEqual([
    "victory",
    "victory",
    "victory",
    "victory",
    "leaderboard",
    "leaderboard",
    "leaderboard",
    "leaderboard",
    "bracket",
  ]);
  expect(presentationPhase("victory", 43999, true, 25)).toBe("leaderboard");
  expect(presentationPhase("victory", 44000, true, 25)).toBe("awards");
  expect(presentationPhase("correction", 1000, true, 25)).toBe("correction");
});
test.each([
  [0, 12000],
  [1, 12000],
  [6, 12000],
  [7, 20000],
  [12, 20000],
  [13, 28000],
  [25, 44000],
  [32, 52000],
])(
  "victory gives every ranking page eight seconds for %i rows",
  (count, end) => {
    expect(presentationPhase("victory", 3999, false, count)).toBe("victory");
    expect(presentationPhase("victory", 4000, false, count)).toBe(
      "leaderboard",
    );
    for (const championship of [false, true]) {
      expect(presentationPhase("victory", end - 1, championship, count)).toBe(
        "leaderboard",
      );
      expect(presentationPhase("victory", end, championship, count)).toBe(
        championship ? "awards" : "bracket",
      );
      expect(presentationPhase("leaderboard", end, championship, count)).toBe(
        "leaderboard",
      );
    }
  },
);
test("large wealth uses explicit approximation in TV without unsafe numeric conversion", () => {
  expect(tvWealth("9007199254740993")).toBe("$9,007,199,254,740,993");
  expect(tvWealth(`123456${"0".repeat(262)}`)).toBe("≈ $1.23456 × 10^267");
});
