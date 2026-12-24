import { expect, test } from "@playwright/test";

function wav(seconds = 120) {
  const rate = 8000;
  const data = Buffer.alloc(44 + rate * seconds * 2);
  data.write("RIFF");
  data.writeUInt32LE(data.length - 8, 4);
  data.write("WAVEfmt ", 8);
  data.writeUInt32LE(16, 16);
  data.writeUInt16LE(1, 20);
  data.writeUInt16LE(1, 22);
  data.writeUInt32LE(rate, 24);
  data.writeUInt32LE(rate * 2, 28);
  data.writeUInt16LE(2, 32);
  data.writeUInt16LE(16, 34);
  data.write("data", 36);
  data.writeUInt32LE(data.length - 44, 40);
  return data;
}

test("admin remotely controls TV audio, preserves playback across scenes and clears deleted songs", async ({
  page,
  browser,
}) => {
  test.setTimeout(120000);
  const origin = process.env.E2E_ORIGIN ?? "http://localhost:3100";
  await page.goto("/admin");
  await page.getByLabel("Código de acceso", { exact: true }).fill("ABCDEFGHJK");
  await page
    .getByLabel("Credencial", { exact: true })
    .fill("fictional-admin-secret-123");
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await expect(page.locator("[data-page-title]")).toHaveText("Ediciones");
  const r = await page.request.post("/api/admin/editions", {
    headers: { Origin: origin, "Idempotency-Key": crypto.randomUUID() },
    data: { year: 2096, title: "Prueba de música" },
  });
  expect(r.status()).toBe(201);
  const id = (await r.json()).result.editionId;
  await page.goto(`/admin?edition=${id}&view=broadcast`);
  await expect(
    page.getByRole("heading", { name: "Música de TV" }),
  ).toBeVisible();
  async function upload(name: string) {
    await page
      .getByLabel("Archivo de audio")
      .setInputFiles({ name, mimeType: "audio/wav", buffer: wav() });
    await page
      .getByRole("button", { name: "Subir canción", exact: true })
      .click();
    await expect(
      page.getByText("Canción disponible en TV.", { exact: true }),
    ).toBeVisible({
      timeout: 20000,
    });
    await expect(
      page
        .locator(".broadcast-audio-library li")
        .getByText(name, { exact: true }),
    ).toBeVisible();
  }
  // Delay the first upload without replaying WebKit's multipart body via route.fetch.
  // The request deadline must allow this delay and still send the native FormData.
  await page.evaluate(() => {
    const originalFetch = window.fetch.bind(window);
    window.fetch = async (input, init) => {
      if (init?.method === "PUT" && String(input).includes("/audio/")) {
        window.fetch = originalFetch;
        await new Promise((resolve) => setTimeout(resolve, 16000));
      }
      return originalFetch(input, init);
    };
  });
  await upload("Primera.wav");
  const context = await browser.newContext({
    viewport: { width: 1920, height: 1080 },
    ignoreHTTPSErrors: true,
  });
  try {
    expect(
      (
        await context.request.post(`${origin}/api/auth/family-login`, {
          headers: { Origin: origin },
          data: { editionId: id, accessKey: "e2e-family-fictional-key" },
        })
      ).status(),
    ).toBe(200);
    const tv = await context.newPage();
    await tv.goto(`${origin}/tv`);
    const toolbar = tv.getByRole("toolbar");
    await tv.mouse.move(100, 100);
    await expect(
      toolbar.getByRole("button", { name: "Pantalla completa" }),
    ).toBeVisible();
    await expect(toolbar.getByRole("button")).toHaveCount(1);
    await expect(
      tv.locator("select, input[type=range], audio[controls]"),
    ).toHaveCount(0);
    await expect(page.locator("audio:not(.admin-countdown-audio)")).toHaveCount(
      0,
    );
    await expect(page.locator(".admin-countdown-audio")).toHaveJSProperty(
      "paused",
      true,
    );
    const audio = tv.locator("audio");
    const state = () =>
      audio.evaluate((a: HTMLAudioElement) => ({
        paused: a.paused,
        time: a.currentTime,
        volume: a.volume,
        src: a.currentSrc,
      }));
    await upload("Segunda.wav");
    const select = page.getByLabel("Canción de TV");
    const play = page.getByRole("button", {
      name: "Reproducir / Continuar",
      exact: true,
    });
    const pause = page.getByRole("button", { name: "Pausar", exact: true });
    await select.selectOption({ label: "Primera.wav" });
    await play.click();
    await expect(audio).toHaveAttribute("src", /audio\/[a-f0-9-]+$/);
    await tv.mouse.move(102, 102);
    await toolbar.getByRole("button", { name: "Pantalla completa" }).click();
    await expect.poll(async () => (await state()).time).toBeGreaterThan(0.3);
    const beforeScene = (await state()).time;
    const broadcast = await (
      await page.request.get(`/api/editions/${id}/broadcast`)
    ).json();
    const changed = await page.request.post(
      `/api/admin/editions/${id}/broadcast`,
      {
        headers: { Origin: origin, "Idempotency-Key": crypto.randomUUID() },
        data: {
          command: "set_scene",
          scene: "intermission",
          expectedSceneVersion: broadcast.sceneVersion,
          matchId: null,
          attemptId: null,
          revisionId: null,
          participantId: null,
        },
      },
    );
    expect(changed.status()).toBe(200);
    await expect(tv.locator('[data-scene="intermission"]')).toBeVisible();
    await expect
      .poll(async () => (await state()).time)
      .toBeGreaterThan(beforeScene);
    expect((await state()).paused).toBe(false);
    await tv.mouse.move(101, 101);
    await tv.screenshot({
      path: `docs/evidence/tv-audio-remote/${browser.browserType().name()}/tv.png`,
    });
    await pause.click();
    await expect.poll(async () => (await state()).paused).toBe(true);
    const paused = await state();
    const volume = page.getByLabel("Volumen de TV", { exact: true });
    // Lose the HTTP reply after commit. The UI must reconcile without issuing
    // a second write, and the TV must still apply the committed volume.
    let uncertainWrites = 0;
    await page.route(
      `**/api/admin/editions/${id}/audio/playback`,
      async (route) => {
        uncertainWrites++;
        await route.fetch();
        await route.abort("failed");
        await page.unroute(`**/api/admin/editions/${id}/audio/playback`);
      },
    );
    await volume.focus();
    await page.keyboard.press("End");
    await expect(volume).toHaveValue("100");
    await expect.poll(async () => (await state()).volume).toBe(1);
    await expect(page.getByText(/No se confirmó la orden\./)).toBeVisible();
    expect(uncertainWrites).toBe(1);
    await expect(volume).toBeEnabled();
    await volume.focus();
    await page.keyboard.press("Home");
    await expect(volume).toHaveValue("0");
    await expect.poll(async () => (await state()).volume).toBe(0);
    // Reading/polling a paused state does not advance the media position.
    expect(Math.abs((await state()).time - paused.time)).toBeLessThan(0.2);
    await page.screenshot({
      path: `docs/evidence/tv-audio-remote/${browser.browserType().name()}/admin.png`,
      fullPage: true,
    });
    for (const width of [360, 390, 430]) {
      await page.setViewportSize({ width, height: 844 });
      await page.locator(".broadcast-audio-controls").scrollIntoViewIfNeeded();
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBeLessThanOrEqual(width);
      await page.locator(".broadcast-audio-library").screenshot({
        path: `docs/evidence/tv-audio-remote/${browser.browserType().name()}/admin-${width}.png`,
      });
    }
    await page.setViewportSize({ width: 1280, height: 720 });
    await play.click();
    await expect.poll(async () => (await state()).paused).toBe(false);
    await expect
      .poll(async () => (await state()).time)
      .toBeGreaterThan(paused.time + 0.2);
    // Reloading the console preserves TV playback; reloading the TV starts the
    // selected song again. Each TV owns its media position.
    await page.reload();
    await expect(select).toHaveValue(/.+/);
    await expect(volume).toHaveValue("0");
    const beforeReload = (await state()).time;
    await page.reload();
    await expect(select).toHaveValue(/.+/);
    await expect
      .poll(async () => (await state()).time)
      .toBeGreaterThan(beforeReload);
    await tv.reload();
    await expect(audio).toHaveAttribute("src", /audio\/[a-f0-9-]+$/);
    await tv.mouse.move(100, 100);
    await tv.getByRole("button", { name: "Pantalla completa" }).click();
    await expect.poll(async () => (await state()).time).toBeGreaterThan(0);
    await expect.poll(async () => (await state()).volume).toBe(0);
    // Exercise the blocked-play UI independently of the engine's autoplay
    // preference, then restore native play on the TV's only button gesture.
    await tv.evaluate(() => {
      const original = HTMLMediaElement.prototype.play;
      HTMLMediaElement.prototype.play = () =>
        Promise.reject(new DOMException("Blocked for test", "NotAllowedError"));
      window.addEventListener(
        "pointerdown",
        () => {
          HTMLMediaElement.prototype.play = original;
        },
        { once: true },
      );
    });
    await select.selectOption({ label: "Segunda.wav" });
    await expect.poll(async () => (await state()).paused).toBe(true);
    await play.click();
    await tv.mouse.move(105, 105);
    await expect(
      tv.getByText(
        "Audio bloqueado por el navegador. Pulsa Pantalla completa para habilitarlo.",
      ),
    ).toBeVisible();
    await tv.getByRole("button", { name: "Pantalla completa" }).click();
    await expect.poll(async () => (await state()).paused).toBe(false);
    expect((await state()).src).not.toBe(paused.src);
    await audio.evaluate((a: HTMLAudioElement) => {
      a.currentTime = a.duration - 0.1;
    });
    await expect.poll(async () => (await state()).paused).toBe(true);
    await volume.focus();
    await page.keyboard.press("End");
    await expect.poll(async () => (await state()).volume).toBe(1);
    expect((await state()).paused).toBe(true);
    await play.click();
    await expect.poll(async () => (await state()).paused).toBe(false);
    expect((await state()).time).toBeLessThan(5);
    await page
      .getByRole("button", { name: "Eliminar Segunda.wav", exact: true })
      .click();
    await expect(select).toHaveValue("");
    await expect.poll(async () => (await state()).paused).toBe(true);
    await expect(audio).not.toHaveAttribute("src", /.+/);
    await expect(play).toBeDisabled();
    await tv.reload();
    await expect(audio).not.toHaveAttribute("src", /.+/);
    await expect(tv.getByRole("button")).toHaveCount(1);
  } finally {
    await context.close();
  }
});
