const { test, expect } = require("@playwright/test");
const AxeBuilder = require("@axe-core/playwright").default;
const { generatePuzzle, measureGridVisibility } = require("./helpers");

test("iPad cannot open an empty activity with a tap", async ({ page }) => {
  await page.goto("/index.html");
  const studentTab = page.locator("#tab-student");
  await expect(studentTab).toBeDisabled();
  const bounds = await studentTab.boundingBox();
  await page.touchscreen.tap(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
  await expect(page.locator("#section-teacher")).toBeVisible();
  await expect(page.locator("#section-student")).toBeHidden();
  await expect(page.locator("#student-tab-help")).toBeVisible();
});

test("teacher controls are finger-sized and whole setting boxes open on tap", async ({ page }) => {
  await page.goto("/index.html");
  const box = page.locator("#advanced-settings-details");
  await box.scrollIntoViewIfNeeded();
  const bounds = await box.boundingBox();
  // Bottom-right corner of the box, well away from the summary text.
  await page.touchscreen.tap(bounds.x + bounds.width - 12, bounds.y + bounds.height - 6);
  await expect(box).toHaveAttribute("open", "");
  await page.locator(".sample-management").evaluate(details => { details.open = true; });
  for (const selector of [".category-chip", ".lib-word-chip", ".sample-action-btn", "#lib-search", ".lang-btn"]) {
    for (const control of await page.locator(selector).all()) {
      if (!(await control.isVisible())) continue;
      const size = await control.boundingBox();
      expect(Math.min(size.width, size.height), `${selector} touch target`).toBeGreaterThanOrEqual(44);
    }
  }
});

test("a tap on the board sends no click to whatever appears under the finger", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await generatePuzzle(page, { size: "8", timer: "0", openStudent: false });
  await page.locator("#teacher-open-student-button").tap();
  await page.locator("#student-start-button").tap();
  // The last tap of a game renders the end card under the finger; the tap's click
  // then pressed "Play again" and wiped the finished board.
  await page.evaluate(() => {
    window.__clicks = [];
    document.addEventListener("click", event => window.__clicks.push(event.target.id || event.target.className), true);
  });
  await page.locator('[data-row="3"][data-col="3"]').tap();
  await page.waitForTimeout(400);
  expect(await page.evaluate(() => window.__clicks)).toEqual([]);
});

test("an iPad pupil takes a definition to the grid by touch with hints switched off", async ({ page }) => {
  test.slow(process.platform === "linux", "Opening clues and checking the full grid in both orientations can exceed 30 seconds on Linux WebKit.");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/es.html");
  await page.locator("#title-input").fill("Frutas");
  await page.locator("#words-input").fill("naranja\nmembrillo\npera\nmanzana\nplátano\nfresa\nkiwi\ncereza\nmelón\nuva\ngranada\ncastaña");
  await page.getByRole("checkbox", { name: "Jugar por definiciones" }).tap();
  await page.locator("#advanced-settings-details summary").tap();
  await page.locator("#size-input").selectOption("12");
  await page.locator("#hints-input").selectOption("0");
  await page.locator("#generate-button").tap();
  await page.locator("#teacher-open-student-button").tap();
  await page.locator("#student-start-button").tap();
  const caption = page.locator("#grid-definition");
  const cells = page.locator("#puzzle-grid .grid-cell");
  for (const [index, viewport] of [{ width: 810, height: 1080 }, { width: 1080, height: 810 }].entries()) {
    await page.setViewportSize(viewport);
    const clue = page.locator("#word-list button").nth(index);
    const text = await clue.innerText();
    await clue.tap();
    await page.getByRole("button", { name: "Buscar en el tablero" }).tap();
    await expect(caption).toHaveText(text);
    await expect(caption).toBeInViewport({ ratio: 1 });
    await expect(cells.first()).toBeFocused();
    await expect(cells.first()).toBeInViewport({ ratio: 1 });
    await expect(cells.last()).toBeInViewport({ ratio: 1 });
    await expect(page.locator(".grid-cell.is-hint")).toHaveCount(0);
  }
  await cells.last().tap();
  await expect(cells.last()).toHaveClass(/is-anchor/);
  await expect(caption).toBeInViewport({ ratio: 1 });
});

test("an iPad pupil can ask for a hint from a definition and review the most-assisted words after reloading", async ({ page }) => {
  test.slow(process.platform === "linux", "Restoring hints, solving six words by touch and reviewing them can exceed 30 seconds on Linux WebKit.");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/es.html");
  await page.locator("#title-input").fill("El cielo");
  await page.locator("#words-input").fill("sol\nluna\nnube\nlluvia\nestrella\nviento");
  await page.getByRole("checkbox", { name: "Jugar por definiciones" }).tap();
  await page.locator("#advanced-settings-details summary").tap();
  await page.locator("#hints-input").selectOption("3");
  await page.locator("#generate-button").tap();
  await page.locator("#teacher-open-student-button").tap();
  await page.locator("#student-start-button").tap();

  await page.locator("#hint-button").tap();
  await page.locator("#hint-word-select").selectOption({ label: "Masa blanca o gris que flota en el cielo." });
  await page.locator("#hint-start-button").tap();
  const wind = page.getByRole("button", { name: "Aire que se mueve.", exact: true });
  const request = page.getByRole("button", { name: "Pista para esta palabra" });
  await wind.tap();
  await expect(request).toBeVisible();
  const target = await request.boundingBox();
  expect(Math.min(target.width, target.height)).toBeGreaterThanOrEqual(44);
  await request.tap();
  await expect(page.locator("#hint-modal")).toBeHidden();
  await expect(page.locator("#active-hint-text")).toContainText("Aire que se mueve.");
  await expect(page.locator("#active-hint-text")).not.toContainText(/viento/i);
  await expect(page.locator(".grid-cell.is-hint")).toHaveCount(1);
  await page.locator("#active-hint-direction").tap();
  await expect(page.locator(".grid-cell.is-hint")).toHaveCount(2);
  await expect(page.locator("#hint-button")).toHaveText("Pista (0)");

  await page.reload();
  await page.locator("#student-start-button").tap();
  await wind.tap();
  await expect(request).toHaveAccessibleDescription("Volver a ver esta pista es gratis.");
  await request.tap();
  await expect(page.locator(".grid-cell.is-hint")).toHaveCount(2);
  const paths = await page.evaluate(() => {
    const activity = JSON.parse(localStorage.getItem("word-search-activity-v1"));
    return globalThis.WORD_SEARCH_CORE.decodePuzzleConfig(activity.key).placementPaths;
  });
  for (const path of paths) {
    const cells = path.split(",");
    for (const cell of [cells[0], cells.at(-1)]) {
      const [row, col] = cell.split(".");
      await page.locator(`.grid-cell[data-row="${row}"][data-col="${col}"]`).tap();
    }
  }
  await expect(page.locator("#progress-text")).toHaveText("6 / 6");
  await page.locator("#review-words-button").tap();
  await expect(page.locator("#word-definition-title")).toHaveText("viento");
  await page.locator("#word-review-next").tap();
  await expect(page.locator("#word-definition-title")).toHaveText("nube");
});

for (const lang of ["ca", "es", "en"]) {
  test(`${lang} iPad profile supports taps, orientation changes and recovery`, async ({ page }) => {
    // A full classroom round trip (play, rotate, reload, unlock) takes 21-25s on CI
    // runners even when it passes, too close to the default 30s budget.
    test.slow();
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.emulateMedia({ reducedMotion: "reduce" });
    await generatePuzzle(page, { size: "8", timer: "0", openStudent: false });
    await page.locator(`[data-lang="${lang}"]`).tap();
    await page.locator("#teacher-open-student-button").tap();
    await page.locator("#student-start-button").tap();
    await page.locator(".appearance-picker summary").tap();
    for (const swatch of await page.locator(".theme-btn, #contrast-toggle").all()) {
      const bounds = await swatch.boundingBox();
      expect(Math.min(bounds.width, bounds.height), "theme and contrast touch targets").toBeGreaterThanOrEqual(44);
    }
    await page.locator(".appearance-picker summary").tap();
    const cells = await page.evaluate(() => {
      const config = globalThis.WORD_SEARCH_CORE.decodePuzzleConfig(JSON.parse(localStorage.getItem("word-search-activity-v1")).key);
      return config.placementPaths[0].split(",").map(value => value.split(".").map(Number));
    });
    for (const [row, col] of [cells[0], cells[cells.length - 1]]) await page.locator(`[data-row="${row}"][data-col="${col}"]`).tap();
    await expect(page.locator("#progress-text")).toHaveText("1 / 4");
    await page.locator("#hint-button").tap();
    await page.locator("#hint-start-button").tap();
    await expect(page.locator(".grid-cell.is-hint")).toHaveCount(1);
    for (const viewport of [{ width: 1080, height: 810 }, { width: 810, height: 1080 }]) {
      await page.setViewportSize(viewport);
      // The board is sized with viewport units, which WebKit re-resolves on the next
      // frame after a resize, as it does after a real rotation.
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      const metrics = await measureGridVisibility(page);
      expect(metrics.clippedCells).toBe(0);
      expect(metrics.isHorizontallyScrollable).toBe(false);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      await expect(page.locator("#progress-text")).toHaveText("1 / 4");
    }
    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem("word-search-progress-v1")));
    await page.reload();
    await page.locator("#student-start-button").tap();
    await expect(page.locator("#progress-text")).toHaveText("1 / 4");
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem("word-search-progress-v1")).hintStages)).toEqual(saved.hintStages);
    await page.locator("#tab-teacher").tap();
    await page.locator("#pin-input").fill("1234");
    await page.locator("#pin-submit").tap();
    await expect(page.locator("#teacher-ready-card")).toBeVisible();
    expect(errors).toEqual([]);
  });

  test(`${lang} iPad profile prepares accessible print variants with touch`, async ({ page }, testInfo) => {
    test.slow(process.platform === "linux", "Four sheets, an Axe scan and the return to the board can exceed 30 seconds on Linux WebKit.");
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.emulateMedia({ reducedMotion: "reduce" });
    await generatePuzzle(page, { size: "8", timer: "0", openStudent: false });
    await page.locator(`[data-lang="${lang}"]`).tap();
    const activity = await page.evaluate(() => localStorage.getItem("word-search-activity-v1"));
    await page.locator("#teacher-variants-button").tap();
    for (const selector of ["#variants-count", ".variants-checkbox", "#variants-prepare", "#variants-close", "#variants-print"]) {
      const bounds = await page.locator(selector).boundingBox();
      expect(bounds.height, `${selector} touch target`).toBeGreaterThanOrEqual(44);
    }
    await page.locator("#variants-count").selectOption("4");
    await page.locator("#variants-prepare").tap();
    await expect(page.locator("#variants-print")).toBeEnabled();
    await expect(page.locator("#variants-preview .variant-sheet")).toHaveCount(4);
    await page.setViewportSize({ width: 1080, height: 810 });
    expect(await page.locator(".variants-dialog").evaluate(node => node.scrollWidth <= node.clientWidth + 1)).toBe(true);
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
    const screenshot = await page.screenshot({ path: testInfo.outputPath(`ipad-${lang}-variants.png`) });
    await testInfo.attach(`iPad ${lang} variants`, { body: screenshot, contentType: "image/png" });
    await page.locator("#variants-close").tap();
    await expect(page.locator("#variants-modal")).toBeHidden();
    await expect(page.locator("#teacher-variants-button")).toBeFocused();
    expect(await page.evaluate(() => localStorage.getItem("word-search-activity-v1"))).toBe(activity);
    await page.locator("#teacher-open-student-button").tap();
    await expect(page.locator("#student-start-overlay")).toBeVisible();
    await expect(page.locator("#progress-text")).toHaveText("0 / 4");
    expect(errors).toEqual([]);
  });
}

test("a teacher saves a sheet by touch and a pupil can read the remaining words in either orientation", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  const words = "gat\ngos\npilota\nsol\nmar\nlluna\nratolí\ngall\nherba\nflor";
  await generatePuzzle(page, {
    title: "El pati", words, size: "8", timer: "0", openStudent: false,
    formTemplate: "https://docs.google.com/forms/d/e/test/viewform?entry.1=&entry.2=&entry.3=&entry.4=",
  });
  await page.getByRole("button", { name: "Desar aquesta fitxa" }).tap();
  await expect(page.locator("#teacher-ready-note")).toContainText("Les meves fitxes");
  await page.locator("#teacher-open-student-button").tap();
  await page.locator("#student-start-button").tap();
  await expect(page.locator("#board-instructions")).toBeVisible();
  await expect(page.locator("#board-instructions")).toContainText("Busca cap a la dreta → o cap avall ↓.");
  await page.locator("#finish-today-button").tap();
  await page.locator("#confirm-modal-confirm").tap();
  await page.locator("#completion-missing summary").tap();
  const missing = page.locator("#completion-missing-words");
  await expect(missing.getByRole("button")).toHaveText(words.split("\n"));
  for (const viewport of [{ width: 1024, height: 768 }, { width: 1080, height: 810 }, { width: 810, height: 1080 }]) {
    await page.setViewportSize(viewport);
    // Scrolling a clipped child into view can mask an overflow:hidden parent.
    // Centre only the card and check all actions together, before any tap.
    await page.locator("#completion-message").evaluate(node => node.scrollIntoView({ block: "center" }));
    for (const id of ["completion-message-title", "send-results-button", "review-words-button", "view-board-button"]) {
      await expect(page.locator(`#${id}`)).toBeInViewport({ ratio: 0.99 });
    }
    await missing.scrollIntoViewIfNeeded();
    await expect(missing).toBeInViewport();
    const word = missing.getByRole("button", { name: "pilota" });
    await word.tap();
    await expect(page.locator("#word-review-grid .is-solution")).toHaveCount(6);
    await expect(page.locator("#word-review-path")).toBeVisible();
    await page.locator("#word-definition-close").tap();
    await expect(word).toBeFocused();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  }
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
});
