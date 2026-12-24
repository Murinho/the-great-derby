import { expect, test, type Page } from "@playwright/test";

import type { AdminSnapshot } from "../../packages/contracts/src/tournament.js";

const origin = process.env.E2E_ORIGIN ?? "http://localhost:3100";

async function observeCountdown(page: Page) {
  await page.addInitScript(() => {
    let clickedAt = 0;
    document.addEventListener(
      "click",
      (event) => {
        if (
          event.target instanceof Element &&
          event.target.closest("button")?.textContent?.trim() ===
            "Iniciar cuenta regresiva"
        )
          clickedAt = performance.now();
      },
      { capture: true },
    );
    const play = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function () {
      if (this.src.includes("mariokart-countdown")) {
        const root = document.documentElement;
        root.dataset.countdownPlays = String(
          Number(root.dataset.countdownPlays ?? 0) + 1,
        );
        root.dataset.countdownDelay = String(performance.now() - clickedAt);
      }
      return play.call(this);
    };
  });
}

async function readyCountdown(page: Page, year: number) {
  await observeCountdown(page);
  const derby = await fixture(page, year);
  await derby.navigate("Control de carrera");
  for (const name of ["Presentar", "Abrir apuestas", "Cerrar apuestas"])
    await page.getByRole("button", { name, exact: true }).click();
  const audio = page.locator(".admin-countdown-audio");
  await expect
    .poll(() => audio.evaluate((el: HTMLAudioElement) => el.readyState))
    .toBe(4);
  return { ...derby, audio };
}

async function fixture(page: Page, year: number, start = true) {
  await page.goto("/admin");
  await page.getByLabel("Código de acceso", { exact: true }).fill("ABCDEFGHJK");
  await page
    .getByLabel("Credencial", { exact: true })
    .fill("fictional-admin-secret-123");
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await expect(page.locator("[data-page-title]")).toHaveText("Ediciones");
  async function post(path: string, data: unknown) {
    const response = await page.request.post(path, {
      headers: { Origin: origin, "Idempotency-Key": crypto.randomUUID() },
      data,
    });
    expect(response.status(), await response.text()).toBeLessThan(300);
    return response.json();
  }
  const fixtureYear = year + test.info().repeatEachIndex * 10;
  const id = (
    await post("/api/admin/editions", {
      year: fixtureYear,
      title: "Ensayo ficticio de continuidad",
    })
  ).result.editionId;
  const A = `/api/admin/editions/${id}`;
  async function snapshot(): Promise<AdminSnapshot> {
    const response = await page.request.get(`${A}/snapshot`);
    expect(response.status()).toBe(200);
    return response.json();
  }
  async function command(path: string, body: Record<string, unknown> = {}) {
    return post(`${A}/${path}`, {
      expectedStateVersion: (await snapshot()).publicState.stateVersion,
      ...body,
    });
  }
  for (const i of [0, 1]) {
    const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    const code = (fixtureYear * 2 + i)
      .toString(16)
      .split("")
      .map((c) => alphabet[Number.parseInt(c, 16)])
      .join("")
      .padStart(10, "A");
    const person = await post("/api/admin/participants", {
      defaultDisplayName: `Ensayo de controles ${year} ${i}`,
      defaultNickname: null,

      accessCode: code,
      pin: "000042",
    });
    await command("participants", {
      participantId: person.id,
      canRace: true,
      canBet: false,
      initialRating: "1500.000000000000",
      ratingSource: "new_default",
      ratingSourceEditionId: null,
    });
  }
  for (const path of start
    ? ["bracket/generate", "bracket/confirm", "start"]
    : ["bracket/generate", "bracket/confirm"])
    await command(path);
  const nav = page.getByRole("navigation", {
    name: "Administración",
    exact: true,
  });
  async function navigate(name: string) {
    const menu = page.getByRole("button", { name: "☰ Menú", exact: true });
    if (await menu.isVisible()) {
      await menu.click();
      await page
        .getByRole("navigation", { name: "Navegación móvil", exact: true })
        .getByRole("button", { name, exact: true })
        .click();
    } else await nav.getByRole("button", { name, exact: true }).click();
    await expect(page.locator("[data-page-title]")).toHaveText(name);
  }
  async function interactive() {
    const navigationButtons = page.locator(".admin-sidebar nav button");
    expect(await navigationButtons.count()).toBeGreaterThan(0);
    for (const button of await navigationButtons.all())
      await expect(button).toBeEnabled();
    await expect(page.locator("dialog[open]")).toHaveCount(0);
    await expect(page.locator(".connection-state")).toContainText("Conectado");
  }
  async function pauseDialog() {
    await navigate("Recuperación y cierre");
    await page
      .getByRole("button", { name: "Pausar edición", exact: true })
      .click();
    const dialog = page.getByRole("dialog", {
      name: "Pausar edición",
      exact: true,
    });
    await dialog
      .getByLabel("Motivo", { exact: true })
      .fill("Ensayo de recuperación del panel");
    return dialog;
  }
  async function finish() {
    // Only API-created fictional fixtures in the runner's dedicated *_test DB.
    const state = (await snapshot()).publicState;
    if (state.edition.status !== "in_progress") return;
    if (state.edition.pausedAt) await command("resume");
    const match = state.currentMatch ?? state.nextMatch;
    if (!match) {
      await command("close");
      return;
    }
    if (match.a.kind !== "participant")
      throw new Error("Missing fixture match");
    if (match.status === "scheduled")
      await command(`matches/${match.id}/present`);
    const winner = match.result?.winnerId ?? match.a.participantId;
    const attempt = match.attempt?.id ?? null;
    if (match.status !== "provisional")
      await command(`matches/${match.id}/provisional-result`, {
        kind: "forfeit",
        winnerId: winner,
        expectedAttemptId: attempt,
        reason: "Cierre del ensayo ficticio",
      });
    await command(`matches/${match.id}/settle`, {
      expectedWinnerId: winner,
      expectedRevision: match.result?.revisionNumber ?? 0,
      expectedAttemptId: attempt,
    });
    await command("close");
  }
  await page.goto(`/admin?edition=${id}&view=broadcast`);
  await expect(
    page.getByText("Consola actualizada", { exact: true }),
  ).toBeVisible();
  return { A, snapshot, navigate, interactive, pauseDialog, finish };
}

test("countdown audio plays immediately, cancels, restarts, survives admin navigation and never autoplays on reload", async ({
  page,
}) => {
  const derby = await readyCountdown(page, 2085);
  try {
    const audio = derby.audio;
    const start = page.getByRole("button", {
      name: "Iniciar cuenta regresiva",
      exact: true,
    });
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route("**/matches/*/start-attempt", async (route) => {
      await gate;
      await route.continue();
    });
    await start.click();
    await expect(page.locator("html")).toHaveAttribute(
      "data-countdown-plays",
      "1",
    );
    expect(
      Number(await page.locator("html").getAttribute("data-countdown-delay")),
    ).toBeLessThan(100);
    await expect
      .poll(() =>
        audio.evaluate(
          (el: HTMLAudioElement) => !el.paused && el.currentTime > 0,
        ),
      )
      .toBe(true);
    // The real supplied audio is decoded and playing while the command is held.
    expect((await derby.snapshot()).publicState.currentMatch?.status).toBe(
      "betting_closed",
    );
    release();
    await page
      .getByRole("button", { name: "Cancelar cuenta regresiva", exact: true })
      .click();
    await expect
      .poll(() =>
        audio.evaluate(
          (el: HTMLAudioElement) => el.paused && el.currentTime === 0,
        ),
      )
      .toBe(true);
    await page.unroute("**/matches/*/start-attempt");
    await expect(start).toBeEnabled();
    await start.click();
    await expect(page.locator("html")).toHaveAttribute(
      "data-countdown-plays",
      "2",
    );
    await expect
      .poll(() =>
        audio.evaluate(
          (el: HTMLAudioElement) => !el.paused && el.currentTime < 1,
        ),
      )
      .toBe(true);
    const playingElement = await audio.elementHandle();
    const beforeNavigation = await audio.evaluate(
      (el: HTMLAudioElement) => el.currentTime,
    );
    await derby.navigate("Transmisión");
    await expect(page.locator(".race-lifecycle")).toHaveCount(0);
    await expect(audio).toHaveCount(1);
    expect(
      await audio.evaluate((el, original) => el === original, playingElement),
    ).toBe(true);
    await expect
      .poll(() =>
        audio.evaluate(
          (el: HTMLAudioElement, position) =>
            !el.paused && el.currentTime > position,
          beforeNavigation,
        ),
      )
      .toBe(true);
    await derby.navigate("Resumen");
    await derby.navigate("Control de carrera");
    expect(
      await audio.evaluate((el, original) => el === original, playingElement),
    ).toBe(true);
    await expect(page.locator("html")).toHaveAttribute(
      "data-countdown-plays",
      "2",
    );
    await expect
      .poll(() => audio.evaluate((el: HTMLAudioElement) => el.ended))
      .toBe(true);
    await page.reload();
    await expect(page.locator(".race-clock")).toBeVisible();
    await expect(page.locator("html")).not.toHaveAttribute(
      "data-countdown-plays",
    );
    expect(await audio.evaluate((el: HTMLAudioElement) => el.paused)).toBe(
      true,
    );
  } finally {
    await derby.finish();
  }
});

for (const [index, width] of [1440, 390].entries()) {
  test(`countdown audio allows navigation and TV volume changes with a pending start response at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    const derby = await readyCountdown(page, 2088 + index);
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const reply = page.waitForResponse((response) =>
      response.url().endsWith("/start-attempt"),
    );
    let starts = 0;
    await page.route("**/matches/*/start-attempt", async (route) => {
      starts++;
      const response = await route.fetch();
      // Commit is real, but keep the HTTP reply pending throughout navigation.
      await gate;
      await route.fulfill({ response });
    });
    try {
      await page
        .getByRole("button", { name: "Iniciar cuenta regresiva", exact: true })
        .click();
      await expect(
        page.getByText("Pendiente de confirmación…", { exact: true }),
      ).toBeVisible();
      for (const button of await page
        .locator(".admin-sidebar nav button")
        .all())
        await expect(button).toBeEnabled({ timeout: 500 });
      const audio = await derby.audio.elementHandle();
      await derby.navigate("Transmisión");
      await expect(derby.audio).toHaveJSProperty("paused", false);
      expect(
        await derby.audio.evaluate((el, original) => el === original, audio),
      ).toBe(true);
      const volume = page.getByLabel("Volumen de TV", { exact: true });
      await expect(volume).toBeEnabled();
      await volume.focus();
      await page.keyboard.press("End");
      await expect(volume).toHaveValue("100");
      await expect
        .poll(async () => {
          const response = await page.request.get(
            `${derby.A.replace("/admin", "")}/audio/playback`,
          );
          return (await response.json()).volume;
        })
        .toBe(100);
      await expect(
        page.getByText("Pendiente de confirmación…", { exact: true }),
      ).toBeVisible();
      await expect(page.locator("html")).toHaveAttribute(
        "data-countdown-plays",
        "1",
      );
      expect(starts).toBe(1);
      await derby.navigate("Ediciones");
      await expect(
        page
          .getByRole("button", { name: "Seleccionar edición", exact: true })
          .first(),
      ).toBeDisabled();
      await derby.navigate("Control de carrera");
      await expect(
        page.getByRole("button", { name: "Registrar resultado", exact: true }),
      ).toBeDisabled();
      release();
      expect((await reply).status()).toBe(201);
      await expect(
        page.getByText(/Operación confirmada \(versión/),
      ).toBeVisible();
      await derby.navigate("Control de carrera");
      await expect(page.locator(".race-clock")).toBeVisible();
    } finally {
      release();
      await reply;
      await derby.finish();
    }
  });
}

test("countdown audio stops on rejection and unknown response without replay on recovery", async ({
  page,
}) => {
  const derby = await readyCountdown(page, 2086);
  try {
    const start = page.getByRole("button", {
      name: "Iniciar cuenta regresiva",
      exact: true,
    });
    await page.route("**/matches/*/start-attempt", (route) =>
      route.fulfill({
        status: 409,
        json: {
          code: "STALE_COMMAND",
          message: "Ensayo",
          requestId: "fixture",
        },
      }),
    );
    await start.click();
    await expect(page.getByText(/Rechazada: el estado cambió/)).toBeVisible();
    await expect
      .poll(() => derby.audio.evaluate((el: HTMLAudioElement) => el.paused))
      .toBe(true);
    await page.unroute("**/matches/*/start-attempt");
    await page.route("**/matches/*/start-attempt", async (route) => {
      await route.fetch();
      await route.abort("failed");
    });
    await expect(start).toBeEnabled();
    await start.click();
    await expect(page.getByText(/Resultado desconocido/)).toBeVisible();
    await expect
      .poll(() => derby.audio.evaluate((el: HTMLAudioElement) => el.paused))
      .toBe(true);
    await derby.navigate("Transmisión");
    await page
      .getByRole("button", { name: "Consultar comprobante", exact: true })
      .click();
    await derby.navigate("Control de carrera");
    await expect(page.locator(".race-clock")).toBeVisible();
    await expect(page.locator("html")).toHaveAttribute(
      "data-countdown-plays",
      "2",
    );
  } finally {
    await derby.finish();
  }
});

test("countdown audio failure does not block a race and storage failure never plays it", async ({
  page,
}) => {
  const derby = await readyCountdown(page, 2087);
  try {
    await page.evaluate(() => {
      const set = Storage.prototype.setItem;
      Storage.prototype.setItem = function (key, value) {
        if (key.startsWith("derby.intent:"))
          throw new DOMException("Ensayo", "QuotaExceededError");
        set.call(this, key, value);
      };
    });
    const start = page.getByRole("button", {
      name: "Iniciar cuenta regresiva",
      exact: true,
    });
    await start.click();
    await expect(
      page.getByText(/No se pudo conservar la intención/),
    ).toBeVisible();
    await expect(page.locator("html")).not.toHaveAttribute(
      "data-countdown-plays",
    );
    await page.reload();
    await expect(start).toBeEnabled();
    await page.evaluate(() => {
      HTMLMediaElement.prototype.play = () =>
        Promise.reject(new DOMException("Ensayo", "NotAllowedError"));
    });
    await start.click();
    await expect(
      page.getByText(
        "No se pudo reproducir el sonido. Sigue la cuenta regresiva en pantalla.",
      ),
    ).toBeVisible();
    await expect(page.locator(".race-clock")).toBeVisible();
  } finally {
    await derby.finish();
  }
});

test("broadcast and pause/resume commands unlock subsequent controls without reload", async ({
  page,
}) => {
  const derby = await fixture(page, 2080);
  try {
    const broadcastPath = `${derby.A.replace("/admin", "")}/broadcast`;
    await page.evaluate(() =>
      document.addEventListener(
        "click",
        (event) => {
          if (
            event.target instanceof Element &&
            event.target.closest("button")?.textContent?.trim() ===
              "Consultar estado de transmisión"
          )
            document.documentElement.setAttribute(
              "data-broadcast-retry",
              "yes",
            );
        },
        { capture: true },
      ),
    );
    await page.route(`**${broadcastPath}`, async (route) => {
      if (
        (await page.locator("html").getAttribute("data-broadcast-retry")) ===
        "yes"
      )
        await route.continue();
      else
        await route.fulfill({
          status: 503,
          json: {
            code: "SERVICE_UNAVAILABLE",
            message: "Fallo ficticio de lectura",
            requestId: "fixture",
          },
        });
    });
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await expect(
      page.getByRole("button", { name: "Manual", exact: true }),
    ).toBeDisabled();
    await expect(
      page.getByRole("button", {
        name: "Consultar estado de transmisión",
        exact: true,
      }),
    ).toBeEnabled();
    await page.screenshot({
      path: `docs/evidence/m07-admin-continuity/${process.env.E2E_BROWSER === "webkit" ? "webkit" : "chromium"}/broadcast-read-recovery.png`,
      fullPage: true,
    });
    await page
      .getByRole("button", {
        name: "Consultar estado de transmisión",
        exact: true,
      })
      .click();
    await expect(
      page.getByText("Consola actualizada", { exact: true }),
    ).toBeVisible();
    await page.unroute(`**${broadcastPath}`);
    for (const name of ["Manual", "Automático", "Manual"]) {
      await page.getByRole("button", { name, exact: true }).click();
      await expect(
        page.getByRole("button", { name, exact: true }),
      ).toHaveAttribute("aria-pressed", "true");
      await expect(
        page.getByRole("button", { name: "Omitir animación", exact: true }),
      ).toBeEnabled();
      await derby.interactive();
    }
    for (const scene of ["Cuadro del torneo", "Bienvenida", "En breve"]) {
      await page
        .locator(".scene-picker")
        .getByRole("button", { name: scene, exact: true })
        .click();
      await page
        .getByRole("button", { name: "Mostrar en TV", exact: true })
        .click();
      await expect(page.locator(".presentation-controls")).toContainText(
        `Escena actual: ${scene}`,
      );
      await expect(
        page.getByRole("button", { name: "Omitir animación", exact: true }),
      ).toBeEnabled();
      await derby.interactive();
    }
    for (let cycle = 0; cycle < 2; cycle++) {
      const dialog = await derby.pauseDialog();
      await dialog
        .getByRole("button", { name: "Confirmar pausa", exact: true })
        .click();
      await expect(
        page.getByRole("button", { name: "Reanudar edición", exact: true }),
      ).toBeEnabled();
      await derby.interactive();
      await derby.navigate("Transmisión");
      await page
        .getByRole("button", { name: "Omitir animación", exact: true })
        .click();
      await expect(
        page.getByRole("button", { name: "Automático", exact: true }),
      ).toBeEnabled();
      await derby.navigate("Recuperación y cierre");
      await page
        .getByRole("button", { name: "Reanudar edición", exact: true })
        .click();
      await expect(
        page.getByRole("button", { name: "Pausar edición", exact: true }),
      ).toBeEnabled();
      await derby.interactive();
    }
  } finally {
    await derby.finish();
  }
});

for (const [fault, year] of [
  ["before_commit", 2081],
  ["after_commit", 2082],
] as const) {
  test(`uncertain pause ${fault} has reachable receipt recovery inside its modal`, async ({
    page,
  }) => {
    const derby = await fixture(page, year);
    if (fault === "after_commit")
      await page.setViewportSize({ width: 390, height: 844 });
    let first: { key: string; body: string } | undefined;
    const attempts: { key: string; body: string }[] = [];
    page.on("request", (request) => {
      if (
        request.method() === "POST" &&
        request.url().endsWith(`${derby.A}/pause`)
      )
        attempts.push({
          key: request.headers()["idempotency-key"] ?? "",
          body: request.postData() ?? "",
        });
    });
    try {
      const before = (await derby.snapshot()).publicState.stateVersion;
      const dialog = await derby.pauseDialog();
      await page.route(`**${derby.A}/pause`, async (route) => {
        first = {
          key: route.request().headers()["idempotency-key"] ?? "",
          body: route.request().postData() ?? "",
        };
        if (fault === "after_commit") {
          await route.fetch();
          await route.abort("failed");
        } else
          await route.fulfill({
            status: 500,
            json: {
              code: "INTERNAL_ERROR",
              message: "Fallo ficticio",
              requestId: "fixture",
            },
          });
      });
      await dialog
        .getByRole("button", { name: "Confirmar pausa", exact: true })
        .click();
      // These controls used to be behind the inert modal, trapping the organizer.
      await expect(
        dialog.getByRole("button", {
          name: "Consultar comprobante",
          exact: true,
        }),
      ).toBeVisible();
      await expect(
        dialog.getByRole("button", {
          name: "Reintentar misma intención",
          exact: true,
        }),
      ).toBeEnabled();
      await expect(
        dialog.getByRole("button", { name: "Confirmar pausa", exact: true }),
      ).toBeDisabled();
      await page.screenshot({
        path: `docs/evidence/m07-admin-continuity/${process.env.E2E_BROWSER === "webkit" ? "webkit" : "chromium"}/pause-${fault}-recovery.png`,
        fullPage: true,
      });
      if (fault === "before_commit") {
        await dialog
          .getByRole("button", { name: "Consultar comprobante", exact: true })
          .click();
        await expect(
          dialog.getByText(/Comprobante aún no visible/),
        ).toBeVisible();
        await expect(
          dialog.getByRole("textbox", { name: "Motivo", exact: true }),
        ).toHaveValue("Ensayo de recuperación del panel");
        expect((await derby.snapshot()).publicState.stateVersion).toBe(before);
      }
      await page.unroute(`**${derby.A}/pause`);
      if (fault === "after_commit")
        await dialog
          .getByRole("button", { name: "Consultar comprobante", exact: true })
          .click();
      else
        await dialog
          .getByRole("button", {
            name: "Reintentar misma intención",
            exact: true,
          })
          .click();
      await expect(
        page.getByRole("button", { name: "Reanudar edición", exact: true }),
      ).toBeEnabled();
      await derby.interactive();
      expect(first?.key).toBeTruthy();
      expect(
        attempts.every((a) => a.key === first?.key && a.body === first?.body),
      ).toBe(true);
      expect(attempts).toHaveLength(fault === "after_commit" ? 1 : 2);
      const after = (await derby.snapshot()).publicState;
      expect(BigInt(after.stateVersion)).toBe(BigInt(before) + 1n);
      expect(after.edition.pausedAt).not.toBeNull();
      const receipt = await page.request.get(`/api/operations/${first?.key}`);
      expect(receipt.status()).toBe(200);
      expect((await receipt.json()).receipt.operationId).toBe(first?.key);
      await page
        .getByRole("button", { name: "Reanudar edición", exact: true })
        .click();
      await expect(
        page.getByRole("button", { name: "Pausar edición", exact: true }),
      ).toBeEnabled();
    } finally {
      await page.unroute(`**${derby.A}/pause`);
      await derby.finish();
    }
  });
}

test("an unsubmitted roster panel can close while data freshness blocks writes", async ({
  page,
  context,
}) => {
  const derby = await fixture(page, 2083, false);
  await page.setViewportSize({ width: 390, height: 844 });
  await derby.navigate("Inscripciones");
  await page
    .getByRole("button", { name: /^Editar inscripción/ })
    .first()
    .click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  try {
    await context.setOffline(true);
    await page.evaluate(() => window.dispatchEvent(new Event("offline")));
    await expect(page.locator(".connection-state")).toContainText(
      "Reconectando",
    );
    await expect(
      dialog.getByRole("button", { name: "Cerrar panel", exact: true }),
    ).toBeEnabled();
    await dialog
      .getByRole("button", { name: "Cerrar panel", exact: true })
      .click();
    await expect(page.locator("dialog[open]")).toHaveCount(0);
    await context.setOffline(false);
    await page.evaluate(() => window.dispatchEvent(new Event("online")));
    await derby.navigate("Sorteo e inicio");
    await page
      .getByRole("button", { name: "Iniciar edición", exact: true })
      .click();
    const startDialog = page.getByRole("dialog", {
      name: "Confirmación de inicio",
      exact: true,
    });
    await expect(startDialog).toBeVisible();
    await context.setOffline(true);
    await page.evaluate(() => window.dispatchEvent(new Event("offline")));
    await expect(
      startDialog.getByRole("button", {
        name: "Confirmar inicio oficial",
        exact: true,
      }),
    ).toBeDisabled();
    await expect(
      startDialog.getByRole("button", {
        name: "Volver a revisar",
        exact: true,
      }),
    ).toBeEnabled();
    await page.keyboard.press("Escape");
    await expect(page.locator("dialog[open]")).toHaveCount(0);
  } finally {
    await context.setOffline(false);
  }
});

test("attempt retry and result modals can recover lost committed responses and continue", async ({
  page,
}) => {
  const derby = await fixture(page, 2084);
  try {
    await derby.navigate("Control de carrera");
    for (const name of [
      "Presentar",
      "Abrir apuestas",
      "Cerrar apuestas",
      "Iniciar cuenta regresiva",
    ])
      await page.getByRole("button", { name, exact: true }).click();
    await expect(
      page.getByRole("button", { name: "Repetir intento", exact: true }),
    ).toBeEnabled();
    const match = (await derby.snapshot()).publicState.currentMatch;
    if (!match) throw new Error("Missing fixture match");
    const repeatPath = `${derby.A}/matches/${match.id}/repeat`;
    await page.route(`**${repeatPath}`, async (route) => {
      await route.fetch();
      await route.abort("failed");
    });
    await page
      .getByRole("button", { name: "Repetir intento", exact: true })
      .click();
    const retry = page.getByRole("dialog", {
      name: "Repetir intento",
      exact: true,
    });
    await retry
      .getByRole("button", { name: "Confirmar repetición", exact: true })
      .click();
    await expect(retry.getByText(/Resultado desconocido/)).toBeVisible();
    await retry
      .getByRole("button", { name: "Consultar comprobante", exact: true })
      .click();
    await expect(
      page.getByRole("button", {
        name: "Iniciar cuenta regresiva",
        exact: true,
      }),
    ).toBeEnabled();
    await derby.interactive();
    await page.unroute(`**${repeatPath}`);
    await page
      .getByRole("button", { name: "Iniciar cuenta regresiva", exact: true })
      .click();
    await expect(
      page.getByRole("button", { name: "Registrar resultado", exact: true }),
    ).toBeEnabled();
    await page
      .getByRole("button", { name: "Registrar resultado", exact: true })
      .click();
    const result = page.getByRole("dialog", {
      name: "Registrar resultado",
      exact: true,
    });
    await result.getByRole("radio", { name: "Retiro", exact: true }).check();
    await result.locator(".winner-options input").first().check();
    await result
      .getByRole("textbox", { name: "Motivo del retiro", exact: true })
      .fill("Ensayo ficticio de recuperación de resultado");
    const resultPath = `${derby.A}/matches/${match.id}/provisional-result`;
    await page.route(`**${resultPath}`, async (route) => {
      await route.fetch();
      await route.abort("failed");
    });
    await result
      .getByRole("button", { name: "Revisar resultado", exact: true })
      .click();
    await expect(result.getByText(/Resultado desconocido/)).toBeVisible();
    await result
      .getByRole("button", { name: "Consultar comprobante", exact: true })
      .click();
    await expect(
      page.getByRole("button", { name: "Confirmar resultado", exact: true }),
    ).toBeEnabled();
    await derby.interactive();
    await page.unroute(`**${resultPath}`);
    await page
      .getByRole("button", { name: "Confirmar resultado", exact: true })
      .click();
    await expect(
      page.getByRole("button", {
        name: "Presentar siguiente carrera",
        exact: true,
      }),
    ).toHaveCount(0);
    await expect
      .poll(
        async () =>
          !!(await derby.snapshot()).publicState.championships.raceChampionId,
      )
      .toBe(true);
    await derby.interactive();
  } finally {
    await page.unrouteAll({ behavior: "ignoreErrors" });
    await derby.finish();
  }
});
