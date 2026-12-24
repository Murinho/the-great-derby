import { expect, test } from "@playwright/test";
import sharp from "sharp";
import { bettingSummaryFixture } from "../fixtures/betting-summary.js";

test("profile controls remain editable, centered and accessible across participant widths and lock states", async ({
  page,
}, info) => {
  const { state, person } = bettingSummaryFixture();
  const own = state.participants.find((p) => p.id === person.identity.id);
  if (!own) throw new Error("Missing fixture participant");
  own.displayName = "Participante de ensayo";
  own.nickname = "Mi apodo";
  own.photo = {
    url: `/api/participants/${own.id}/photo/00000000-0000-4000-8000-000000000001`,
  };
  state.edition.status = "in_progress";
  state.edition.pausedAt = null;
  const image = await sharp({
    create: { width: 128, height: 128, channels: 3, background: "#ae8d4a" },
  })
    .png()
    .toBuffer();
  await page.addInitScript(() => {
    class TestSource extends EventTarget {
      constructor() {
        super();
        setTimeout(() => this.dispatchEvent(new Event("open")), 0);
      }
      close() {}
    }
    Object.defineProperty(window, "EventSource", { value: TestSource });
  });
  await page.route("**/api/auth/session", (r) =>
    r.fulfill({
      json: {
        kind: "account",
        accountId: 3,
        participantId: own.id,
        role: "player",
        expiresAt: "2099-12-18T00:00:00.000Z",
        permissions: ["account.read"],
      },
    }),
  );
  await page.route("**/api/editions", (r) =>
    r.fulfill({ json: [state.edition] }),
  );
  await page.route("**/api/editions/1/snapshot", (r) =>
    r.fulfill({ json: state }),
  );
  await page.route("**/api/editions/1/me", (r) => r.fulfill({ json: person }));
  await page.route(`**${own.photo.url}`, (r) =>
    r.fulfill({ contentType: "image/png", body: image }),
  );
  await page.goto("/?edition=1");
  const nav = page.getByRole("navigation", { name: "Participante" });
  const open = () =>
    nav.getByRole("button", { name: "Perfil", exact: true }).click();
  await open();
  const form = page.locator(".participant-profile-form");
  const name = form.getByRole("textbox", { name: "Mi nombre", exact: true });
  const nickname = form.getByRole("textbox", { name: "Mi apodo", exact: true });
  const save = form.getByRole("button", {
    name: "Guardar mi perfil",
    exact: true,
  });
  const photo = page.locator(".participant-profile-photo");
  await expect(name).toHaveValue(own.displayName);
  await expect(nickname).toHaveValue(own.nickname);
  await expect(save).toBeEnabled(); // Existing behavior allows saving without edits.
  await expect(photo.locator('input[type="file"]')).toHaveCount(1);
  await expect(photo.locator("img")).toBeVisible();
  await page.setViewportSize({ width: 390, height: 1200 });
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({
    path: info.outputPath("profile-default-390.png"),
    fullPage: true,
  });
  await name.fill("N".repeat(80));
  await nickname.fill("A".repeat(40));
  await name.focus();
  await page.keyboard.press("Tab");
  await expect(nickname).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(save).toBeFocused();
  await save.blur();
  for (const width of [320, 360, 375, 390, 414, 430, 768, 1440]) {
    await page.setViewportSize({ width, height: 850 });
    const inputs = await form.locator("input").evaluateAll((fields) =>
      fields.map((field) => {
        const rect = field.getBoundingClientRect();
        const style = getComputedStyle(field);
        return {
          width: rect.width,
          height: rect.height,
          border: style.borderTopWidth,
          borderStyle: style.borderTopStyle,
          fontSize: Number.parseFloat(style.fontSize),
        };
      }),
    );
    expect(inputs[0]).toEqual(inputs[1]);
    expect(inputs[0]).toMatchObject({ border: "2px", borderStyle: "solid" });
    expect(inputs[0]?.height).toBeGreaterThanOrEqual(48);
    expect(inputs[0]?.fontSize).toBeGreaterThanOrEqual(16);
    const centered = await photo.evaluate((card) => {
      const center = (el: Element) => {
        const r = el.getBoundingClientRect();
        return r.x + r.width / 2;
      };
      return [
        ".photo-editor-portrait",
        ".photo-change",
        "small",
        ".photo-remove",
      ].every((selector) => {
        const el = card.querySelector(selector);
        return el && Math.abs(center(card) - center(el)) < 1;
      });
    });
    expect(centered).toBe(true);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    await expect(
      nav.getByRole("button", { name: "Perfil", exact: true }),
    ).toHaveAttribute("aria-current", "page");
    await page.screenshot({
      path: info.outputPath(`profile-${width}.png`),
      fullPage: true,
    });
  }
  // A short viewport approximates the remaining space when a mobile keyboard opens.
  await page.setViewportSize({ width: 320, height: 480 });
  await nickname.focus();
  await save.scrollIntoViewIfNeeded();
  expect(
    await save.evaluate((el) => {
      const r = el.getBoundingClientRect();
      const nav = document
        .querySelector(".prediction-nav")
        ?.getBoundingClientRect();
      return r.top >= 0 && r.bottom <= (nav?.top ?? innerHeight);
    }),
  ).toBe(true);
  await page
    .getByRole("button", { name: "Cerrar sesión", exact: true })
    .scrollIntoViewIfNeeded();

  await page.setViewportSize({ width: 390, height: 850 });
  own.photo = null;
  await page.reload();
  await open();
  await expect(photo.locator(".participant-photo")).toContainText("PE");
  await expect(
    photo.getByRole("button", { name: "Cambiar foto", exact: true }),
  ).toBeVisible();
  await expect(
    photo.getByRole("button", { name: "Quitar foto", exact: true }),
  ).toHaveCount(0);
  await photo
    .getByRole("button", {
      name: "Elegir foto para Participante de ensayo",
      exact: true,
    })
    .click();
  await photo.locator('input[type="file"]').setInputFiles([]);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await photo.locator('input[type="file"]').setInputFiles({
    name: "unsupported.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("fixture"),
  });
  await expect(photo.getByRole("status")).toHaveText(
    "Elige un archivo JPG, PNG o WebP.",
  );
  await photo.locator('input[type="file"]').setInputFiles({
    name: "large.png",
    mimeType: "image/png",
    buffer: Buffer.alloc(5_242_881),
  });
  await expect(photo.getByRole("status")).toHaveText(
    "La foto supera los 5 MB.",
  );
  await page.screenshot({
    path: info.outputPath("profile-no-photo-390.png"),
    fullPage: true,
  });

  let writes = 0;
  let release = () => {};
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/api/editions/1/me/profile", async (r) => {
    writes++;
    await pending;
    await r.fulfill({
      status: 422,
      json: {
        code: "VALIDATION_ERROR",
        message: "Fixture rejection",
        requestId: "fixture",
      },
    });
  });
  await nickname.fill("Cambio de ensayo");
  await save.dblclick();
  await expect(save).toBeDisabled();
  await expect(name).toBeDisabled();
  expect(writes).toBe(1);
  release();
  await expect(
    page.getByText("Operación rechazada: VALIDATION_ERROR", { exact: true }),
  ).toBeVisible();
  await expect(save).toBeEnabled();
  await expect(nickname).toHaveValue("Cambio de ensayo");

  for (const locked of ["paused", "completed"] as const) {
    state.edition.status = locked === "completed" ? "completed" : "in_progress";
    state.edition.pausedAt = locked === "paused" ? state.serverTime : null;
    await page.reload();
    await open();
    await expect(name).toBeDisabled();
    await expect(nickname).toBeDisabled();
    await expect(save).toBeDisabled();
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.screenshot({
      path: info.outputPath(`profile-${locked}-390.png`),
      fullPage: true,
    });
  }
});
