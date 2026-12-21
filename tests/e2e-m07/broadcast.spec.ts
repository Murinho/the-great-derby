import { expect, test } from "@playwright/test";
import type {
  BroadcastSnapshot,
  EditionSnapshot,
} from "../../packages/contracts/src/tournament.js";
import { DEFAULT_CHARACTER } from "../../packages/contracts/src/auth.js";
const origin = process.env.E2E_ORIGIN ?? "http://localhost:3100";

test("M07 independent admin, two participants and restricted TV: attempts, recovery, correction and ceremonies", async ({
  page,
  browser,
}) => {
  test.setTimeout(120000);
  const failures: string[] = [];
  page.on("pageerror", (e) => failures.push(e.message));
  await page.goto("/admin");
  await page.getByLabel("Código de acceso", { exact: true }).fill("ABCDEFGHJK");
  await page
    .getByLabel("Credencial", { exact: true })
    .fill("fictional-admin-secret-123");
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await expect(page.locator("[data-page-title]")).toHaveText("Ediciones");
  async function post(path: string, data: unknown, key = crypto.randomUUID()) {
    const r = await page.request.post(path, {
      headers: { Origin: origin, "Idempotency-Key": key },
      data,
    });
    expect(r.status(), await r.text()).toBeLessThan(300);
    return r.json();
  }
  const id = (
    await post("/api/admin/editions", {
      year: 2077,
      title: "Navidad · Ensayo de transmisión M07",
    })
  ).result.editionId;
  const A = `/api/admin/editions/${id}`,
    E = `/api/editions/${id}`;
  const snapshot = async (): Promise<EditionSnapshot> =>
    (await (await page.request.get(`${A}/snapshot`)).json()).publicState;
  const broadcast = async (): Promise<BroadcastSnapshot> =>
    (await page.request.get(`${E}/broadcast`)).json();
  const command = async (path: string, body: Record<string, unknown> = {}) =>
    post(`${A}/${path}`, {
      expectedStateVersion: (await snapshot()).stateVersion,
      ...body,
    });
  const codes = ["MNBVCXZASD", "MNBVCXZASF", "MNBVCXZASG", "MNBVCXZASH"];
  const people = [];
  for (const [i, name] of [
    "Ana Centella de la Navidad",
    "Bruno",
    "Carlos",
    "Sofía Aurora",
  ].entries()) {
    const p = await post("/api/admin/participants", {
      defaultDisplayName: name,
      defaultNickname: i % 2 ? "Aurora" : "Centella",
      defaultCharacter: {
        ...DEFAULT_CHARACTER,
        uniform: i % 2 ? "green" : "burgundy",
        skin: i === 2 ? "deep" : "warm",
        hairColor: i % 2 ? "black" : "brown",
      },
      accessCode: codes[i],
      pin: "000042",
    });
    people.push(p);
    await command("participants", {
      participantId: p.id,
      canRace: true,
      canBet: true,
      initialRating: "1500.000000000000",
      ratingSource: "new_default",
      ratingSourceEditionId: null,
    });
  }
  for (const p of ["bracket/generate", "bracket/confirm", "start"])
    await command(p);
  await page.goto(`/admin?edition=${id}&view=broadcast`);
  await expect(
    page.getByRole("heading", { name: "Transmisión", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText("Consola actualizada", { exact: true }),
  ).toBeVisible();
  const tvContext = await browser.newContext({
    viewport: { width: 1920, height: 1080 },
    reducedMotion: "reduce",
    ignoreHTTPSErrors: true,
  });
  const playerContexts = await Promise.all(
    [0, 1].map(() =>
      browser.newContext({
        viewport: { width: 390, height: 844 },
        ignoreHTTPSErrors: true,
      }),
    ),
  );
  const tv = await tvContext.newPage();
  tv.on("pageerror", (e) => failures.push(e.message));
  const tvRequests: string[] = [];
  tv.on("request", (r) => {
    if (r.url().includes("/api/")) tvRequests.push(r.url());
  });
  const players = await Promise.all(playerContexts.map((c) => c.newPage()));
  try {
    await tvContext.request.post(`${origin}/api/auth/family-login`, {
      headers: { Origin: origin },
      data: { editionId: id, accessKey: "e2e-family-fictional-key" },
    });
    await tv.goto("/tv");
    await expect(tv.locator("[data-scene=welcome]")).toBeVisible();
    await expect(tv.getByRole("navigation")).toHaveCount(0);
    for (const [i, p] of players.entries()) {
      await playerContexts[i]?.request.post(`${origin}/api/auth/login`, {
        headers: { Origin: origin },
        data: { accessCode: codes[i], pin: "000042" },
      });
      await p.goto(`/?edition=${id}`);
      await p.getByRole("button", { name: "Pronosticar", exact: true }).click();
      await expect(p.getByText("Actualizado", { exact: true })).toBeVisible();
    }
    for (const path of [
      `${E}/me`,
      `${A}/snapshot`,
      `${E.replace(String(id), String(id + 1))}/broadcast`,
    ])
      expect(
        (await tvContext.request.get(`${origin}${path}`)).status(),
      ).toBeGreaterThanOrEqual(400);
    expect(
      (
        await tvContext.request.post(`${origin}${A}/broadcast`, {
          headers: { Origin: origin, "Idempotency-Key": crypto.randomUUID() },
          data: {
            command: "neutral",
            expectedSceneVersion: (await broadcast()).sceneVersion,
          },
        })
      ).status(),
    ).toBe(403);
    const dir = `docs/evidence/m07/${process.env.E2E_BROWSER === "webkit" ? "webkit" : "chromium"}`;
    async function tvShot(name: string) {
      const footer = tv.locator(".tv-content > .tv-page");
      if (await footer.count()) {
        const bounds = await footer.boundingBox();
        expect((bounds?.y ?? 0) + (bounds?.height ?? 0)).toBeLessThanOrEqual(
          1032,
        );
      }
      await tv.screenshot({ path: `${dir}/tv-${name}-1080.png` });
    }
    async function scene(name: string) {
      const s = await broadcast(),
        c = s.eligibility.find((e) => e.scene === name);
      expect(c?.allowed).toBe(true);
      await post(`${A}/broadcast`, {
        command: "set_scene",
        expectedSceneVersion: s.sceneVersion,
        scene: name,
        ...c?.refs,
      });
      await expect(tv.locator(`[data-scene=${name}]`)).toBeVisible();
    }
    await expect(tv.locator(".tv-local-controls")).not.toHaveClass(/visible/);
    await tvShot("welcome");
    await scene("bracket");
    await tvShot("bracket");
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.screenshot({
      path: `${dir}/admin-broadcast-desktop.png`,
      fullPage: true,
    });
    for (const width of [360, 390, 430]) {
      await page.setViewportSize({ width, height: 844 });
      await expect(page.locator(".scene-picker")).toBeVisible();
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
      await page.screenshot({
        path: `${dir}/admin-broadcast-${width}.png`,
        fullPage: true,
      });
    }
    await page.setViewportSize({ width: 1440, height: 1000 });
    const first = (await snapshot()).nextMatch;
    if (!first) throw new Error("fixture");
    const M = `matches/${first.id}`;
    await command(`${M}/present`);
    await expect(tv.locator("[data-scene=versus]")).toBeVisible();
    await tvShot("versus");
    await command(`${M}/open-betting`);
    await expect(tv.locator("[data-scene=betting_open]")).toBeVisible();
    const portraits = await tv
      .locator(".tv-opponent > .tv-portrait")
      .evaluateAll((nodes) =>
        nodes.map((n) => ({
          width: n.getBoundingClientRect().width,
          height: n.getBoundingClientRect().height,
        })),
      );
    expect(portraits[0]?.width).toBe(portraits[1]?.width);
    expect(portraits[0]?.height).toBe(portraits[1]?.height);
    await tvShot("betting-open");
    // A form survives background refresh and temporary transport failure.
    const p = players[0];
    if (!p) throw new Error("fixture");
    const form = p.locator(".prediction-form");
    await expect(form).toBeVisible();
    const input = form.getByLabel("Cantidad (DC)", { exact: true });
    await input.fill("73");
    await playerContexts[0]?.setOffline(true);
    await p.evaluate(() => window.dispatchEvent(new Event("offline")));
    await expect(p.getByText(/Reconectando…/).first()).toBeVisible();
    await p.screenshot({
      path: `${dir}/participant-reconnecting-390.png`,
      fullPage: true,
    });
    await expect(input).toHaveValue("73");
    await playerContexts[0]?.setOffline(false);
    await p.evaluate(() => window.dispatchEvent(new Event("online")));
    await expect(p.getByText("Actualizado", { exact: true })).toBeVisible();
    await expect(input).toHaveValue("73");
    for (const [i, context] of playerContexts.entries()) {
      const pid = people[i]?.id,
        selected = [first.a, first.b].some(
          (s) => s.kind === "participant" && s.participantId === pid,
        )
          ? pid
          : first.a.kind === "participant"
            ? first.a.participantId
            : 0;
      const result = await context.request.post(
        `${origin}${E}/matches/${first.id}/bets`,
        {
          headers: { Origin: origin, "Idempotency-Key": crypto.randomUUID() },
          data: {
            selectedParticipantId: selected,
            amount: "100",
            powerFactor: 1,
          },
        },
      );
      expect(result.status(), await result.text()).toBe(201);
    }
    await post(`${A}/${M}/close-betting`, { expectedState: "betting_open" });
    await expect(tv.locator("[data-scene=betting_closed]")).toBeVisible();
    await tvShot("betting-closed");
    const started = await command(`${M}/start-attempt`, {
      expectedState: "betting_closed",
    });
    const attempt = started.result.attempt;
    await expect(tv.locator("[data-scene=countdown]")).toBeVisible();
    await tvShot("countdown");
    await tv.reload();
    expect(
      (await broadcast()).currentCompetitionState.currentMatch?.attempt
        ?.deadlineAt,
    ).toBe(attempt.deadlineAt);
    await expect(tv.locator("[data-scene=racing]")).toBeVisible();
    await tvShot("racing");
    await tv.reload();
    await expect(tv.locator("[data-scene=racing]")).toBeVisible();
    expect(
      (await broadcast()).currentCompetitionState.currentMatch?.attempt
        ?.deadlineAt,
    ).toBe(attempt.deadlineAt);
    await command(`${M}/repeat`, {
      expectedAttemptId: attempt.id,
      reason: "both_failed",
    });
    await expect(tv.locator("[data-scene=repeat]")).toBeVisible();
    await tvShot("repeat");
    const retry = (
      await command(`${M}/start-attempt`, { expectedState: "repeat" })
    ).result.attempt;
    await expect(tv.locator("[data-scene=racing]")).toBeVisible();
    const winner = first.a.kind === "participant" ? first.a.participantId : 0;
    await command(`${M}/provisional-result`, {
      kind: "physical",
      winnerId: winner,
      expectedAttemptId: retry.id,
      observedFinishMs: null,
      timingMethod: null,
    });
    await command(`${M}/settle`, {
      expectedRevision: 0,
      expectedWinnerId: winner,
      expectedAttemptId: retry.id,
    });
    await expect(tv.locator("[data-scene=victory]")).toBeVisible();
    await tvShot("victory");
    const revision = (await snapshot()).tournament.rounds
      .flatMap((r) => r.matches)
      .find((m) => m.id === first.id)?.result?.revisionId;
    await command(`${M}/rollback`, {
      targetRevisionId: revision,
      reason: "Corregir resultado de ensayo",
      confirm: true,
    });
    await expect(tv.locator("[data-scene=correction]")).toBeVisible();
    await expect(tv.getByText(/¡Victoria,/)).toHaveCount(0);
    await tvShot("correction");
    await command(`${M}/settle`, {
      expectedRevision: 2,
      expectedWinnerId: winner,
      expectedAttemptId: retry.id,
    });
    // Ambiguous broadcast result preserves original UUID and recovers via operation lookup.
    await page.route(`**${A}/broadcast`, async (route) => {
      await route.fetch();
      await route.abort("failed");
    });
    await page
      .getByRole("button", { name: "Repetir presentación", exact: true })
      .click();
    await expect(page.getByText(/Resultado desconocido/)).toBeVisible();
    await page.screenshot({
      path: `${dir}/admin-broadcast-unknown.png`,
      fullPage: true,
    });
    const saved = await page.evaluate(
      () =>
        Object.entries(sessionStorage).find(([k]) =>
          k.startsWith("derby.intent:"),
        )?.[1],
    );
    expect(saved).toBeTruthy();
    await page.unroute(`**${A}/broadcast`);
    let first404 = true;
    await page.route("**/api/operations/*", async (route) => {
      if (first404) {
        first404 = false;
        await route.fulfill({
          status: 404,
          json: {
            code: "OPERATION_NOT_FOUND",
            message: "Ensayo en curso",
            requestId: "fixture",
          },
        });
      } else await route.continue();
    });
    await page
      .getByRole("button", { name: "Consultar comprobante", exact: true })
      .click();
    await expect(page.getByText(/Comprobante aún no visible/)).toBeVisible();
    await page
      .getByRole("button", { name: "Consultar comprobante", exact: true })
      .click();
    await expect(page.getByText(/Operación confirmada/).first()).toBeVisible();
    await page.unroute("**/api/operations/*");
    await scene("leaderboard");
    await tvShot("leaderboard");
    await tv.setViewportSize({ width: 3840, height: 2160 });
    await tv.screenshot({ path: `${dir}/tv-leaderboard-4k.png` });
    await tv.setViewportSize({ width: 1920, height: 1080 });
    // Return to official automatic presentation through the approved command.
    await post(`${A}/broadcast`, {
      command: "neutral",
      mode: "automatic",
      expectedSceneVersion: (await broadcast()).sceneVersion,
    });
    async function finishNext() {
      const s = await snapshot(),
        m = s.nextMatch;
      if (!m) throw new Error("fixture");
      const path = `matches/${m.id}`,
        w = m.a.kind === "participant" ? m.a.participantId : 0;
      await command(`${path}/present`);
      await command(`${path}/provisional-result`, {
        kind: "forfeit",
        winnerId: w,
        expectedAttemptId: null,
        reason: "Retiro ficticio",
      });
      await command(`${path}/settle`, {
        expectedRevision: 0,
        expectedWinnerId: w,
        expectedAttemptId: null,
      });
    }
    await finishNext();
    await scene("grand_final");
    await tvShot("grand-final");
    await finishNext();
    for (const s of ["race_champion", "coin_champion", "awards"]) {
      await scene(s);
      await tvShot(s);
    }
    await command("close");
    await expect(tv.locator("[data-scene=closing]")).toBeVisible();
    await tvShot("closing");
    await page.reload();
    await expect(
      page.getByText("Consola actualizada", { exact: true }),
    ).toBeVisible();
    await tv.reload();
    await expect(tv.locator("[data-scene=closing]")).toBeVisible();
    expect(
      tvRequests.filter((url) =>
        /\/api\/admin\/|\/me(?:\?|$)|\/snapshot/.test(url),
      ),
    ).toEqual([]);
    for (const player of players) {
      await player
        .getByRole("button", { name: "Clasificación", exact: true })
        .click();
      await expect(
        player.getByText("Final · Edición cerrada", { exact: true }),
      ).toBeVisible();
    }
    expect(failures).toEqual([]);
  } finally {
    await tvContext.close();
    await Promise.all(playerContexts.map((c) => c.close()));
  }
});

test("M07 isolated TV presentation fixtures: long names, tied ranks, 32-person sections and title variants", async ({
  page,
}) => {
  const { visualBroadcast } = await import("../fixtures/broadcast.js");
  const dir = `docs/evidence/m07/${process.env.E2E_BROWSER === "webkit" ? "webkit" : "chromium"}`;
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  let fixture = visualBroadcast("bracket");
  await page.route("**/api/auth/session", (r) =>
    r.fulfill({
      json: {
        kind: "family_viewer",
        editionId: 1,
        expiresAt: "2099-12-18T00:00:00.000Z",
        permissions: ["edition.read"],
      },
    }),
  );
  await page.route("**/api/editions/1/broadcast", (r) =>
    r.fulfill({ json: fixture }),
  );
  await page.route("**/api/editions/1/events", (r) =>
    r.fulfill({
      contentType: "text/event-stream",
      body: `retry: 2000\n\nevent: heartbeat\ndata: ${JSON.stringify({ editionId: 1, stateVersion: fixture.stateVersion, sceneVersion: fixture.sceneVersion, serverTime: fixture.serverTime })}\n\n`,
    }),
  );
  for (const [scene, variant] of [
    ["bracket", "normal"],
    ["leaderboard", "normal"],
    ["leaderboard", "huge"],
    ["awards", "shared"],
    ["awards", "many"],
    ["awards", "dual"],
    ["coin_champion", "none"],
  ] as const) {
    fixture = visualBroadcast(scene, variant);
    await page.goto("/tv");
    await expect(page.locator(`[data-scene=${scene}]`)).toBeVisible();
    if (variant === "dual")
      await expect(
        page.getByRole("heading", { name: "Doble Corona", exact: true }),
      ).toBeVisible();
    if (variant === "many")
      await expect(
        page.getByText(/Campeonato compartido · 1–2 de 6/),
      ).toBeVisible();
    if (variant === "none")
      await expect(page.getByText(/Sin campeón elegible/)).toBeVisible();
    if (scene === "bracket")
      await expect(page.locator("[data-race-id]")).toHaveCount(31);
    const frame = await page.locator(".broadcast-frame").boundingBox();
    if (["awards", "coin_champion"].includes(scene)) {
      const status = await page.locator(".tv-content > .tv-page").boundingBox();
      expect((status?.y ?? 0) + (status?.height ?? 0)).toBeLessThan(
        (frame?.y ?? 0) + (frame?.height ?? 0),
      );
    }
    await page.screenshot({
      path: `${dir}/fixture-tv-${scene}-${variant}.png`,
    });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
  }
});
