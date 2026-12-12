const { test, expect } = require("@playwright/test");
const AxeBuilder = require("@axe-core/playwright").default;
const core = require("../../core.js");
const { generatePuzzle, installPausedClock, startStudentSession, solvePlacement } = require("./helpers");

const FORM = "https://docs.google.com/forms/d/e/ABC/viewform?entry.1=n&entry.2=c&entry.3=r&entry.4=t";

// "sol" has a teacher definition with a comma that overrides the library's; "luna" keeps the library's.
function sharedPath(overrides = {}) {
  return `/es.html?p=${encodeURIComponent(core.encodePuzzleConfig({
    version: 2, title: "Ciencias", words: "sol: Estrella que nos da luz, y calor.\nluna", difficulty: "easy",
    size: "8", lang: "es", timer: 0, hints: -1, formTemplate: FORM,
    gridRows: ["SOLXXXXX", "LUNAXXXX", ...Array(6).fill("XXXXXXXX")],
    placementPaths: ["0.0,0.1,0.2", "1.0,1.1,1.2,1.3"], ...overrides,
  }))}`;
}

const SOL = { cells: [{ row: 0, col: 0 }, { row: 0, col: 2 }] };
const LUNA = { cells: [{ row: 1, col: 0 }, { row: 1, col: 3 }] };

function stubSpeech(page, voices) {
  return page.addInitScript(list => {
    window.__spoken = [];
    window.SpeechSynthesisUtterance = class { constructor(text) { this.text = text; } };
    Object.defineProperty(window, "speechSynthesis", {
      configurable: true,
      value: {
        getVoices: () => list,
        speak: utterance => window.__spoken.push({ text: utterance.text, lang: utterance.lang, voice: utterance.voice?.name }),
        cancel() {},
        addEventListener() {},
      },
    });
  }, voices);
}

test.beforeEach(async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
});

for (const formTemplate of ["", FORM]) {
  test(`an extra Enter keeps a completed keyboard result with${formTemplate ? "" : "out"} a form`, async ({ page, browserName }) => {
    await page.goto(sharedPath({ words: "sol", placementPaths: ["0.0,0.1,0.2"], formTemplate }));
    await startStudentSession(page);
    await page.locator('[data-row="0"][data-col="0"]').focus();
    for (const key of ["Enter", "ArrowRight", "ArrowRight", "Enter"]) await page.keyboard.press(key);
    const card = page.locator("#completion-message");
    await expect(card).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.locator("#progress-text")).toHaveText("1 / 1");
    await expect(page.locator("#student-start-overlay")).toBeHidden();
    await expect(page.locator("#student-name-modal")).toBeHidden();
    await page.reload();
    await startStudentSession(page);
    await expect(card).toBeVisible();
    await expect(page.locator("#progress-text")).toHaveText("1 / 1");
    if (!formTemplate) {
      await expect(card).toBeFocused();
      await page.keyboard.press(browserName === "webkit" && process.platform === "darwin" ? "Alt+Tab" : "Tab");
      await expect(page.locator("#play-again-button")).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(page.locator("#progress-text")).toHaveText("0 / 1");
    }
  });
}

test("offline feedback stays by the send button and retry needs a pupil action", async ({ page, context }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => { window.sent = []; window.open = url => window.sent.push(url); });
  const words = "sol\nluna\nmar\ncasa\ngato\nperro\nrosa\nflor\npez\nrana";
  await generatePuzzle(page, { words, size: "12", timer: "0", formTemplate: FORM });
  await startStudentSession(page);
  await page.locator("#finish-today-button").click();
  await page.locator("#confirm-modal-confirm").click();
  await expect(page.locator("#completion-message")).toBeFocused();
  const send = page.locator("#send-results-button");
  const feedback = page.locator("#result-feedback");
  const formLink = page.locator("#result-form-link");
  await expect(formLink).toBeHidden();
  await expect(formLink).not.toHaveAttribute("href");
  await context.setOffline(true);
  await send.click();
  await expect(feedback).toContainText("No hi ha internet");
  await expect(feedback).toBeInViewport({ ratio: 0.99 });
  await expect(send).toBeInViewport({ ratio: 0.99 });
  await expect(page.locator("#student-name-modal")).toBeHidden();
  await context.setOffline(false);
  await expect(feedback).toContainText("Ja tens connexió");
  await send.click();
  await page.locator("#student-nom-input").fill("Mar");
  await context.setOffline(true);
  await page.locator("#student-name-modal button[type=submit]").click();
  await expect(feedback).toContainText("No hi ha internet");
  await context.setOffline(false);
  await expect(feedback).toContainText("Ja tens connexió");
  expect(await page.evaluate(() => window.sent)).toEqual([]);
  await send.click();
  await expect(feedback).toContainText("Prem «Envia»");
  expect(await page.evaluate(() => window.sent.length)).toBe(1);
  await expect(formLink).toBeInViewport({ ratio: 0.99 });
  await expect(formLink).toHaveAttribute("href", await page.evaluate(() => window.sent[0]));
  await context.setOffline(true);
  await expect(feedback).toContainText("No hi ha internet");
  await expect(formLink).toBeHidden();
  await expect(formLink).not.toHaveAttribute("href");
  await context.setOffline(false);
  await expect(feedback).toContainText("Ja tens connexió");
  await expect(formLink).toBeHidden();
  expect(await page.evaluate(() => window.sent.length)).toBe(1);
  await send.click();
  await expect(formLink).toBeVisible();
  await page.locator("#play-again-button").click();
  await expect(formLink).not.toHaveAttribute("href");
  await startStudentSession(page);
  await page.locator("#finish-today-button").click();
  await page.locator("#confirm-modal-confirm").click();
  await expect(send).toBeVisible();
  await expect(feedback).toBeHidden();
  await expect(formLink).toBeHidden();
});

test("a blocked popup leaves a same-tab link to the exact prefilled form", async ({ page }) => {
  await page.addInitScript(() => {
    window.open = url => {
      window.attemptedForm = url;
      throw new Error("Popup blocked");
    };
  });
  await page.route("https://docs.google.com/**", route => route.fulfill({ contentType: "text/html", body: "Form" }));
  await page.goto(sharedPath());
  await startStudentSession(page);
  await solvePlacement(page, SOL);
  await solvePlacement(page, LUNA);
  await page.locator("#send-results-button").click();
  await page.locator("#student-nom-input").fill("Núria");
  await page.locator("#student-name-modal button[type=submit]").click();

  const attempted = await page.evaluate(() => window.attemptedForm);
  expect(new URL(attempted).searchParams.get("entry.1")).toBe("Núria");
  const link = page.getByRole("link", { name: /Si no se ha abierto el formulario/ });
  await expect(link).toHaveAttribute("href", attempted);
  await expect(page.locator("#result-feedback")).toHaveText(/^Pulsa «Enviar» en el formulario/);
  expect((await new AxeBuilder({ page }).include("#completion-message").analyze()).violations).toEqual([]);
  const stored = await page.evaluate(() => JSON.stringify(localStorage));
  expect(stored).not.toContain("Núria");
  expect(stored).not.toContain(attempted);
  await link.click();
  await expect(page).toHaveURL(attempted);
});

test("untimed play time survives a reload and reaches the form with the hints used", async ({ page }) => {
  await installPausedClock(page);
  await page.addInitScript(() => { window.__opened = []; window.open = url => { window.__opened.push(url); return null; }; });
  await page.goto(sharedPath());
  await startStudentSession(page);

  await page.locator("#hint-button").click();
  await page.locator("#hint-word-select").selectOption("SOL");
  await page.locator("#hint-start-button").click();
  await solvePlacement(page, SOL);
  await page.clock.runFor(30_000);
  await page.reload();
  await page.locator("#student-start-button").click();
  await page.clock.runFor(40_000);
  await solvePlacement(page, LUNA);

  await expect(page.locator("#completion-time")).toHaveText("Tiempo: 01:10");
  await page.locator("#send-results-button").click();
  await expect(page.locator("#student-name-text")).toHaveText("Escribe tu nombre para enviar tu resultado.");
  await page.locator("#student-nom-input").fill("Ada");
  await page.locator("#student-name-modal button[type=submit]").click();

  const opened = await page.evaluate(() => window.__opened);
  expect(new URL(opened[0]).searchParams.get("entry.3")).toBe("2/2 · 01:10 · 1 pista");
  await expect(page.locator("#result-feedback")).toHaveText(/Pulsa «Enviar»/);
  await expect(page.locator("#result-form-link")).toHaveAttribute("href", opened[0]);
  await page.reload();
  await startStudentSession(page);
  await expect(page.locator("#result-form-link")).toBeHidden();
  await expect(page.locator("#result-form-link")).not.toHaveAttribute("href");
});

test("a teacher definition from a shared link wins over the library's", async ({ page }) => {
  await page.goto(sharedPath());
  await startStudentSession(page);
  await expect(page.locator("#word-list")).toContainText("sol");
  await expect(page.locator("#word-list")).not.toContainText("Estrella");

  await page.getByRole("button", { name: "sol" }).click();
  await expect(page.locator("#word-definition-text")).toHaveText("Estrella que nos da luz, y calor.");
  await page.locator("#word-definition-close").click();
  await page.getByRole("button", { name: "luna" }).click();
  await expect(page.locator("#word-definition-text")).toHaveText("Satélite que gira alrededor de la Tierra.");
});

test("finish for today keeps a partial score across reload and sends only on request", async ({ page }) => {
  await installPausedClock(page);
  await page.addInitScript(() => { window.__opened = []; window.open = url => { window.__opened.push(url); }; });
  await page.goto(sharedPath());
  await startStudentSession(page);
  await solvePlacement(page, SOL);
  await page.clock.runFor(30_000);
  const finish = page.getByRole("button", { name: "Terminar por hoy", exact: true });
  await finish.click();
  await expect(page.getByRole("button", { name: "Seguir jugando" })).toBeFocused();
  await page.clock.runFor(60_000);
  await page.keyboard.press("Escape");
  await expect(finish).toBeFocused();
  await expect(page.locator("#progress-text")).toHaveText("1 / 2");
  await page.clock.runFor(5_000);
  await finish.click();
  await page.getByRole("dialog").getByRole("button", { name: "Terminar por hoy" }).click();
  await expect(page.locator("#completion-message-title")).toHaveText("Has terminado por hoy");
  await expect(page.locator("#completion-time")).toHaveText("Has encontrado 1 de 2 palabras.");
  await page.locator("#completion-missing summary").click();
  await expect(page.locator("#completion-missing-words")).toHaveText("luna");
  await expect(page.locator("#student-name-modal")).toBeHidden();
  expect(await page.evaluate(() => window.__opened)).toEqual([]);
  await page.clock.runFor(120_000);
  await page.reload();
  await page.getByRole("button", { name: "Ver el resultado" }).click();
  await expect(page.locator("#completion-message")).toBeFocused();
  await page.locator("#view-board-button").click();
  await solvePlacement(page, LUNA);
  await expect(page.locator("#progress-text")).toHaveText("1 / 2");
  await page.locator("#view-result-button").click();
  await page.locator("#send-results-button").click();
  await page.locator("#student-nom-input").fill("Mar");
  await page.locator("#student-name-modal button[type=submit]").click();
  const urls = await page.evaluate(() => window.__opened);
  expect(urls).toHaveLength(1);
  expect(new URL(urls[0]).searchParams.get("entry.3")).toBe("1/2 · 00:35 · 0 pistas");
  await page.locator("#play-again-button").click();
  await startStudentSession(page);
  await expect(page.locator("#progress-text")).toHaveText("0 / 2");
  await expect(finish).toBeVisible();
});

test("teacher definitions keep library chips marked and survive regenerating", async ({ page }) => {
  await generatePuzzle(page, { words: "gat: Animal que miola, petit i suau.\ngos\nvaca", timer: "0", openStudent: false });
  await expect(page.locator(".lib-word-chip", { hasText: /^gat$/ })).toHaveClass(/is-added/);
  await expect(page.locator("#words-count")).toContainText("3");
  await expect(page.locator("#words-feedback")).not.toContainText("gat");

  await page.reload();
  await page.locator("#teacher-open-student-button").click();
  await startStudentSession(page);
  await page.getByRole("button", { name: "gat" }).click();
  await expect(page.locator("#word-definition-text")).toHaveText("Animal que miola, petit i suau.");
});

test("Listen reads the word and definition with a voice in the puzzle's language", async ({ page }) => {
  await stubSpeech(page, [
    { lang: "es-ES", name: "Grandpa (Spanish (Spain))", localService: true },
    { lang: "es-ES", name: "Mónica", localService: true },
    { lang: "en-GB", name: "Daniel", localService: true },
  ]);
  await page.goto(sharedPath());
  await startStudentSession(page);
  await page.getByRole("button", { name: "sol" }).click();
  await expect(page.locator("#word-definition-listen")).toBeVisible();
  const results = await new AxeBuilder({ page }).include("#word-definition-modal").analyze();
  expect(results.violations).toEqual([]);

  await page.locator("#word-definition-listen").click();
  expect(await page.evaluate(() => window.__spoken)).toEqual([
    { text: "sol. Estrella que nos da luz, y calor.", lang: "es-ES", voice: "Mónica" },
  ]);
});

test("Listen stays hidden without a voice for the puzzle's language", async ({ page }) => {
  await stubSpeech(page, [{ lang: "en-GB", name: "Daniel", localService: true }]);
  await page.goto(sharedPath());
  await startStudentSession(page);
  await page.getByRole("button", { name: "sol" }).click();
  await expect(page.locator("#word-definition-text")).toBeVisible();
  await expect(page.locator("#word-definition-listen")).toBeHidden();
});

test("full screen hides the tabs and gives the board the room @chromium", async ({ page, browserName }) => {
  test.skip(browserName !== "chromium", "Fullscreen API checks run in Chromium");
  await page.setViewportSize({ width: 1366, height: 768 });
  await generatePuzzle(page, { timer: "0" });
  await startStudentSession(page);
  const before = await page.locator("#puzzle-grid").boundingBox();

  await page.locator("#fullscreen-toggle").click();
  await expect.poll(() => page.evaluate(() => Boolean(document.fullscreenElement))).toBe(true);
  await expect(page.locator("#fullscreen-toggle")).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".main-tabs")).toBeHidden();
  expect((await page.locator("#puzzle-grid").boundingBox()).width).toBeGreaterThanOrEqual(before.width);

  await page.locator("#fullscreen-toggle").click();
  await expect.poll(() => page.evaluate(() => Boolean(document.fullscreenElement))).toBe(false);
  await expect(page.locator(".main-tabs")).toBeVisible();
});
