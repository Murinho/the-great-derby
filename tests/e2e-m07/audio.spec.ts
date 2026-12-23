import { expect, test } from "@playwright/test";

function wav(seconds = 12) {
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

test("admin uploads and independent TV plays, pauses, resumes, changes and deletes songs", async ({
  page,
  browser,
}) => {
  test.setTimeout(90000);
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
    await expect(page.getByText(name, { exact: true })).toBeVisible();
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
    await expect(
      toolbar.getByRole("button", { name: /Sonido|Consultar estado/i }),
    ).toHaveCount(0);
    const audio = tv.locator("audio");
    const state = () =>
      audio.evaluate((a: HTMLAudioElement) => ({
        paused: a.paused,
        time: a.currentTime,
        volume: a.volume,
        src: a.currentSrc,
      }));
    await upload("Segunda.wav");
    await expect(tv.getByRole("option", { name: "Segunda.wav" })).toHaveCount(
      1,
      { timeout: 15000 },
    );
    await page.screenshot({
      path: `docs/evidence/tv-audio/${browser.browserType().name()}/admin.png`,
      fullPage: true,
    });
    await tv.mouse.move(102, 102);
    await tv.getByLabel("Canción de TV").selectOption({ label: "Primera.wav" });
    await tv
      .getByRole("button", { name: "Reproducir / Continuar", exact: true })
      .click();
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
      path: `docs/evidence/tv-audio/${browser.browserType().name()}/tv.png`,
    });
    await tv.getByRole("button", { name: "Pausar", exact: true }).click();
    await expect(
      tv.getByRole("button", { name: "Reproducir / Continuar", exact: true }),
    ).toBeVisible();
    const paused = await state();
    expect(paused.paused).toBe(true);
    const volume = tv.getByLabel("Volumen local de TV");
    const labels = await toolbar
      .locator("label > span")
      .evaluateAll((elements) =>
        elements.map((e) => {
          const box = e.getBoundingClientRect();
          return box.y + box.height / 2;
        }),
      );
    expect(labels).toHaveLength(2);
    expect(Math.abs((labels[0] ?? 0) - (labels[1] ?? 0))).toBeLessThan(1);
    async function dragVolume(end: 0 | 1) {
      const box = await volume.boundingBox();
      if (!box) throw new Error("Missing volume slider");
      await tv.mouse.move(
        box.x + 8 + (box.width - 16) * Number(await volume.inputValue()),
        box.y + box.height / 2,
      );
      await tv.mouse.down();
      await tv.mouse.move(
        box.x + (end ? box.width - 1 : 1),
        box.y + box.height / 2,
        { steps: 12 },
      );
      await tv.mouse.up();
    }
    await dragVolume(1);
    await expect(volume).toHaveValue("1");
    await expect.poll(async () => (await state()).volume).toBe(1);
    await dragVolume(0);
    await expect(volume).toHaveValue("0");
    await expect.poll(async () => (await state()).volume).toBe(0);
    await volume.focus();
    await tv.keyboard.press("End");
    await expect(volume).toHaveValue("1");
    await tv.keyboard.press("Home");
    await expect(volume).toHaveValue("0");
    await tv
      .getByRole("button", { name: "Reproducir / Continuar", exact: true })
      .click();
    await expect
      .poll(async () => (await state()).time)
      .toBeGreaterThan(paused.time + 0.2);
    await expect(
      toolbar.getByRole("button", { name: "Detener", exact: true }),
    ).toHaveCount(0);
    await tv.getByLabel("Canción de TV").selectOption({ label: "Segunda.wav" });
    await tv
      .getByRole("button", { name: "Reproducir / Continuar", exact: true })
      .click();
    await expect.poll(async () => (await state()).time).toBeGreaterThan(0.2);
    expect((await state()).src).not.toBe(paused.src);
    await page
      .getByRole("button", { name: "Eliminar Segunda.wav", exact: true })
      .click();
    await expect(page.getByText("Segunda.wav", { exact: true })).toHaveCount(0);
    await expect(tv.getByLabel("Canción de TV")).toHaveValue("", {
      timeout: 15000,
    });
    await expect.poll(async () => (await state()).paused).toBe(true);
    await expect(tv.getByRole("option", { name: "Segunda.wav" })).toHaveCount(
      0,
    );
    await expect(
      tv.getByText("Se eliminó la canción seleccionada."),
    ).toBeVisible();
    await tv.reload();
    await expect(tv.getByLabel("Canción de TV")).toHaveValue("");
    expect((await state()).paused).toBe(true);
  } finally {
    await context.close();
  }
});
