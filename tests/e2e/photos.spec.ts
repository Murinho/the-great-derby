import { expect, test } from "@playwright/test";
import sharp from "sharp";
test("photos: pre-login admin upload, crop cancel/retry, participant replace/remove, live TV and fallbacks", async ({
  page,
  browser,
}, info) => {
  test.setTimeout(90000);
  const origin = process.env.E2E_ORIGIN ?? "http://localhost:3100";
  await page.goto("/admin?view=people");
  await page.getByLabel("Código de acceso", { exact: true }).fill("ABCDEFGHJK");
  await page
    .getByLabel("Credencial", { exact: true })
    .fill("fictional-admin-secret-123");
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await expect(page.locator("[data-page-title]")).toHaveText(
    "Participantes y cuentas",
  );
  async function post(path: string, data: unknown) {
    const r = await page.request.post(path, {
      headers: { Origin: origin, "Idempotency-Key": crypto.randomUUID() },
      data,
    });
    expect(r.status(), await r.text()).toBeLessThan(300);
    return r.json();
  }
  const p = await post("/api/admin/participants", {
    accessCode: "ABCDJKLMNP",
    pin: "000042",
    defaultDisplayName: "María del Río con un nombre extraordinariamente largo",
    defaultNickname: null,
  });
  const p2 = await post("/api/admin/participants", {
    accessCode: "ABCDJKLMNQ",
    pin: "000042",
    defaultDisplayName: "Érika",
    defaultNickname: null,
  });
  const eid = (
    await post("/api/admin/editions", { year: 2088, title: "Fotos de ensayo" })
  ).result.editionId;
  const A = `/api/admin/editions/${eid}`,
    E = `/api/editions/${eid}`;
  const state = async () =>
    (await (await page.request.get(`${A}/snapshot`)).json()).publicState;
  for (const person of [p, p2])
    await post(`${A}/participants`, {
      expectedStateVersion: (await state()).stateVersion,
      participantId: person.id,
      canRace: true,
      canBet: true,
      initialRating: "1500.000000000000",
      ratingSource: "new_default",
      ratingSourceEditionId: null,
    });
  for (const path of ["bracket/generate", "bracket/confirm", "start"])
    await post(`${A}/${path}`, {
      expectedStateVersion: (await state()).stateVersion,
    });
  await page.goto(`/admin?view=people&edition=${eid}&person=${p.id}`);
  // A real-sized local image must span multiple socket chunks. Tiny flat-color
  // fixtures hid a backpressure deadlock in the raw multipart request stream.
  const pixels = Buffer.alloc(512 * 512 * 3);
  let seed = 23;
  for (let i = 0; i < pixels.length; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    pixels[i] = seed >>> 24;
  }
  const buffer = await sharp(pixels, {
    raw: { width: 512, height: 512, channels: 3 },
  })
    .jpeg({ quality: 90 })
    .toBuffer();
  expect(buffer.length).toBeGreaterThan(65536);
  const file = { name: "portrait.jpg", mimeType: "image/jpeg", buffer };
  await page.locator('input[type="file"]').setInputFiles(file);
  const crop = page.getByRole("dialog", { name: "Ajustar foto", exact: true });
  await expect(crop).toBeVisible();
  await crop.getByRole("button", { name: "Cancelar", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Subir foto", exact: true }),
  ).toBeVisible();
  await page.locator('input[type="file"]').setInputFiles(file);
  await crop.getByLabel("Zoom", { exact: true }).fill("1.5");
  await crop.getByLabel("Posición horizontal").focus();
  await page.keyboard.press("ArrowRight");
  let fail = true;
  await page.route(`**/api/participants/${p.id}/photo`, async (route) => {
    if (fail && route.request().method() === "POST") {
      fail = false;
      await route.fulfill({
        status: 503,
        json: {
          code: "PHOTO_STORAGE_FAILED",
          message: "Fallo de ensayo",
          requestId: "test",
        },
      });
    } else await route.continue();
  });
  await crop.getByRole("button", { name: "Guardar foto", exact: true }).click();
  await expect(crop.getByRole("status")).toContainText("No se pudo guardar");
  await crop.getByRole("button", { name: "Guardar foto", exact: true }).click();
  await expect(crop).not.toBeVisible();
  await expect(
    page.getByRole("button", { name: "Cambiar foto", exact: true }),
  ).toBeVisible();
  const firstPhoto = (await state()).participants.find(
    (r: { id: number }) => r.id === p.id,
  ).photo.url;
  // Switching admin targets uses the identity of the newly mounted editor.
  await page.goto(`/admin?view=people&edition=${eid}&person=${p2.id}`);
  await page.locator('input[type="file"]').setInputFiles(file);
  await crop.getByRole("button", { name: "Guardar foto", exact: true }).click();
  await expect(crop).not.toBeVisible();
  await expect(page.locator(".photo-editor-portrait img")).toHaveAttribute(
    "src",
    new RegExp(`/participants/${p2.id}/photo/`),
  );
  expect(
    (await state()).participants.find((r: { id: number }) => r.id === p.id)
      .photo.url,
  ).toBe(firstPhoto);
  await page.getByRole("button", { name: "Quitar foto", exact: true }).click();
  await page
    .getByRole("dialog", { name: "Quitar foto", exact: true })
    .getByRole("button", { name: "Quitar foto", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "Subir foto", exact: true }),
  ).toBeVisible();
  await page.goto(`/admin?view=people&edition=${eid}&person=${p.id}`);
  await expect(page.locator(".photo-editor-portrait img")).toHaveAttribute(
    "src",
    firstPhoto,
  );
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.screenshot({ path: info.outputPath("photos-admin.png") });
  const tvContext = await browser.newContext({
      viewport: { width: 1920, height: 1080 },
    }),
    tv = await tvContext.newPage();
  const playerContext = await browser.newContext({
      viewport: { width: 360, height: 800 },
    }),
    player = await playerContext.newPage();
  try {
    await tvContext.request.post(`${origin}/api/auth/family-login`, {
      headers: { Origin: origin },
      data: { editionId: eid, accessKey: "e2e-family-fictional-key" },
    });
    const b = await (await page.request.get(`${E}/broadcast`)).json();
    const eligible = b.eligibility.find(
      (s: { scene: string }) => s.scene === "leaderboard",
    );
    await post(`${A}/broadcast`, {
      command: "set_scene",
      expectedSceneVersion: b.sceneVersion,
      scene: "leaderboard",
      ...eligible.refs,
    });
    await tv.goto(`/tv?edition=${eid}`);
    await expect(tv.locator(`img[src="${firstPhoto}"]`)).toBeVisible();
    await expect(
      tv.getByRole("button", { name: "Subir foto", exact: true }),
    ).toHaveCount(0);
    await playerContext.request.post(`${origin}/api/auth/login`, {
      headers: { Origin: origin },
      data: { accessCode: "ABCDJKLMNP", pin: "000042" },
    });
    await player.goto(`/?edition=${eid}`);
    await player.getByRole("button", { name: "Perfil", exact: true }).click();
    await expect(
      player.getByRole("button", { name: "Cambiar foto", exact: true }),
    ).toBeVisible();
    await player
      .getByLabel("Mi nombre", { exact: true })
      .fill("Edición sin guardar");
    await player.locator('input[type="file"]').setInputFiles(file);
    const pcrop = player.getByRole("dialog", {
      name: "Ajustar foto",
      exact: true,
    });
    await pcrop
      .getByRole("button", { name: "Guardar foto", exact: true })
      .click();
    await expect(pcrop).not.toBeVisible();
    await expect(player.getByLabel("Mi nombre", { exact: true })).toHaveValue(
      "Edición sin guardar",
    );
    const second = (await state()).participants.find(
      (r: { id: number }) => r.id === p.id,
    ).photo.url;
    expect(second).not.toBe(firstPhoto);
    await expect(tv.locator(`img[src="${second}"]`)).toBeVisible();
    for (const width of [320, 360, 390]) {
      await player.setViewportSize({ width, height: 800 });
      expect(
        await player.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
    }
    await player.setViewportSize({ width: 360, height: 800 });
    await player.screenshot({
      path: info.outputPath("photos-profile-360.png"),
      fullPage: true,
    });
    await tv.screenshot({ path: info.outputPath("photos-tv.png") });
    // A failed image falls back and a new immutable reference recovers automatically.
    await player.route(`**${second}`, (route) => route.abort());
    await player.reload();
    await player.getByRole("button", { name: "Perfil", exact: true }).click();
    await expect(player.locator(".photo-editor-portrait img")).toHaveCount(0);
    await expect(player.locator(".photo-editor-portrait")).toContainText("ML");
    await player.locator('input[type="file"]').setInputFiles(file);
    await pcrop
      .getByRole("button", { name: "Guardar foto", exact: true })
      .click();
    await expect(player.locator(".photo-editor-portrait img")).toBeVisible();
    await player
      .getByRole("button", { name: "Quitar foto", exact: true })
      .click();
    await player
      .getByRole("dialog", { name: "Quitar foto", exact: true })
      .getByRole("button", { name: "Quitar foto", exact: true })
      .click();
    await expect(
      player.getByRole("button", { name: "Cambiar foto", exact: true }),
    ).toBeVisible();
    await expect(tv.locator(".tv-portrait img")).toHaveCount(0);
    // The visual refinement must keep the existing explicit save and persistence.
    const ownName = player.getByLabel("Mi nombre", { exact: true });
    const ownNickname = player.getByLabel("Mi apodo", { exact: true });
    const saveProfile = player.getByRole("button", {
      name: "Guardar mi perfil",
      exact: true,
    });
    const saveAndReload = async (
      displayName: string,
      nickname: string | null,
    ) => {
      const response = player.waitForResponse(
        (r) =>
          r.url().endsWith(`${E}/me/profile`) &&
          r.request().method() === "PATCH",
      );
      await saveProfile.click();
      expect((await response).status()).toBe(200);
      await expect(saveProfile).toBeEnabled();
      await player.reload();
      await player.getByRole("button", { name: "Perfil", exact: true }).click();
      await expect(ownName).toHaveValue(displayName);
      await expect(ownNickname).toHaveValue(nickname ?? "");
      const saved = (await state()).participants.find(
        (r: { id: number }) => r.id === p.id,
      );
      expect(saved.displayName).toBe(displayName);
      expect(saved.nickname).toBe(nickname);
    };
    await ownName.fill("Nombre de ensayo");
    await saveAndReload("Nombre de ensayo", null);
    await ownNickname.fill("Apodo de ensayo");
    await saveAndReload("Nombre de ensayo", "Apodo de ensayo");
    await ownName.fill("Nombre actualizado");
    await ownNickname.fill("Apodo actualizado");
    await saveAndReload("Nombre actualizado", "Apodo actualizado");
  } finally {
    await playerContext.close();
    await tvContext.close();
  }
});
