import { expect, test } from "@playwright/test";
import {
  BetDTO,
  ParticipantSnapshot,
} from "../../packages/contracts/src/tournament.js";
import { raceResultFixture } from "../fixtures/race-result.js";

for (const factor of [1, 2, 3] as const) {
  test(`confirmed prediction ×${factor}: saved fields, wrapping and lifecycle`, async ({
    page,
  }, info) => {
    // Isolated read projections: no economic fixtures are persisted.
    const { state, match, result } = raceResultFixture();
    const player = state.participants[0];
    const owner = state.participants[2];
    const statistics = state.leaderboard[0]?.statistics;
    if (!player || !owner || !statistics) throw new Error("Missing profiles");
    player.displayName = "Corredor de ensayo";
    match.status = "betting_closed";
    match.result = null;
    state.currentMatch = match;
    const bet = BetDTO.parse({
      id: 91,
      matchId: match.id,
      ownerId: owner.id,
      selectedParticipantId: player.id,
      amount: "301",
      multiplierCents: "217",
      powerFactor: factor,
      status: "confirmed",
      payout: null,
      revisionId: null,
    });
    const person = ParticipantSnapshot.parse({
      editionId: state.editionId,
      stateVersion: state.stateVersion,
      sceneVersion: state.sceneVersion,
      serverTime: state.serverTime,
      identity: owner,
      wallet: { available: "699", committed: "301", wealth: "1000" },
      // Available inventory deliberately differs from the power saved on the bet.
      powers: [
        { factor: 2, status: "available" },
        { factor: 3, status: "available" },
      ],
      currentBet: bet,
      betHistory: [bet],
      walletTransactions: [],
      personalStatistics: { ...statistics, confirmed: 1 },
    });
    const savedBet = person.betHistory[0];
    if (!savedBet) throw new Error("Missing confirmed bet");
    await page.route("**/api/auth/session", (route) =>
      route.fulfill({
        json: {
          kind: "account",
          accountId: 3,
          role: "player",
          participantId: owner.id,
          expiresAt: "2099-12-18T00:00:00.000Z",
          permissions: ["account.read"],
        },
      }),
    );
    await page.route("**/api/editions", (route) =>
      route.fulfill({ json: [state.edition] }),
    );
    await page.route("**/api/editions/1/snapshot", (route) =>
      route.fulfill({ json: state }),
    );
    await page.route("**/api/editions/1/me", (route) =>
      route.fulfill({ json: person }),
    );
    await page.route("**/api/editions/1/events", (route) =>
      route.fulfill({
        contentType: "text/event-stream",
        body: `event: heartbeat\ndata: ${JSON.stringify({ editionId: 1, stateVersion: state.stateVersion, sceneVersion: state.sceneVersion, serverTime: state.serverTime })}\n\n`,
      }),
    );
    async function openPrediction() {
      await page
        .getByRole("button", { name: "Pronosticar", exact: true })
        .click();
    }
    async function refreshProjection() {
      state.stateVersion = (BigInt(state.stateVersion) + 1n).toString();
      person.stateVersion = state.stateVersion;
      await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    }
    await page.goto("/?edition=1");
    await openPrediction();
    const card = page.locator(".confirmed-prediction");
    await expect(card).toHaveCount(1);
    await expect(card.getByRole("heading")).toHaveText(
      "Ya tienes un pronóstico",
    );
    await expect(card.locator(".confirmed-prediction-status")).toHaveText(
      "Esperando el resultado oficial",
    );
    await expect(card.locator(".confirmed-prediction-player")).toHaveText(
      player.displayName,
    );
    await expect(card.locator(".confirmed-prediction-stake dd")).toHaveText(
      "301 DC",
    );
    // Floor once after applying the power to net gain; the stake is included.
    await expect(card.locator(".confirmed-prediction-return dd")).toHaveText(
      `${["653", "1,005", "1,357"][factor - 1]} DC`,
    );
    if (factor === 1) await expect(card.locator(".power-badge")).toHaveCount(0);
    else
      await expect(card.locator(".power-badge")).toContainText(
        `Poder ×${factor}`,
      );
    await expect(card).not.toContainText(
      /Cuota|Comprobante|Versión|Tu elección|Sin poder|\+/,
    );
    await expect(card.getByRole("img")).toHaveCount(0);
    await expect(
      page.locator(".prediction-page > label > select"),
    ).toBeVisible();
    for (const width of [320, 390, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
      await card.screenshot({
        path: info.outputPath(`existing-x${factor}-${width}.png`),
      });
    }
    await page.getByRole("button", { name: "Mi saldo", exact: true }).click();
    await openPrediction();
    await expect(card.getByRole("heading")).toHaveText(
      "Ya tienes un pronóstico",
    );
    await page.reload();
    await openPrediction();
    await expect(card).toHaveCount(1);

    // Stress values stay read-only and use the same confirmed bet projection.
    player.displayName = "NombreDeEnsayoSinEspacios".repeat(3);
    savedBet.amount = "9".repeat(268);
    await refreshProjection();
    await expect(card.locator(".confirmed-prediction-player")).toHaveText(
      player.displayName,
    );
    for (const width of [320, 390, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
      await card.screenshot({
        path: info.outputPath(`large-x${factor}-${width}.png`),
      });
    }
    await page.setViewportSize({ width: 640, height: 900 });
    await page.evaluate(() => {
      document.documentElement.style.zoom = "2";
    });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    await page.evaluate(() => {
      document.documentElement.style.zoom = "1";
    });

    // Public and private snapshots can finish in either order.
    savedBet.amount = "301";
    match.status = "settled";
    await refreshProjection();
    await expect(card).toHaveCount(0);
    await expect(
      page.getByText("Actualizando pronóstico…", { exact: true }),
    ).toBeVisible();
    for (const status of ["won", "lost", "voided", "confirmed"] as const) {
      savedBet.status = status;
      savedBet.revisionId = status === "confirmed" ? null : result.revisionId;
      savedBet.payout =
        status === "confirmed"
          ? null
          : status === "lost"
            ? "0"
            : status === "won"
              ? (["653", "1005", "1357"][factor - 1] ?? null)
              : "301";
      match.status =
        status === "voided"
          ? "voided_pending_resolution"
          : status === "confirmed"
            ? "repeat"
            : "settled";
      match.result = ["won", "lost"].includes(status)
        ? {
            ...result,
            winnerId: status === "won" ? player.id : result.profileB.id,
          }
        : null;
      await refreshProjection();
      if (status === "confirmed") {
        await expect(card).toBeVisible();
      } else {
        await expect(card).toHaveCount(0);
        await expect(
          page.locator(
            status === "voided"
              ? ".prediction-card .outcome-badge"
              : ".betting-summary .betting-outcome",
          ),
        ).toHaveText(
          {
            won: "Acertaste",
            lost: "Sin acierto",
            voided: "Anulado · Reembolsado",
          }[status],
        );
        await expect(
          page.getByText("Esperando el resultado oficial", { exact: true }),
        ).toHaveCount(0);
      }
    }
  });
}
