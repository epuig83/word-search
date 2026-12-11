const { test, expect } = require("@playwright/test");
const AxeBuilder = require("@axe-core/playwright").default;
const core = require("../../core.js");
const { startStudentSession, solvePlacement, installPausedClock } = require("./helpers");

test("a Spanish worksheet stays Spanish when edited, reloaded and saved from Catalan menus", async ({ page }) => {
  await page.goto("/es.html");
  await page.locator("#title-input").fill("El cielo");
  await page.locator("#words-input").fill("sol\nluna");
  await page.locator("#generate-button").click();
  await page.locator("#save-worksheet-button").click();
  const select = page.locator("#sample-select");
  const saved = await select.inputValue();
  await page.locator('[data-lang="ca"]').click();
  await select.selectOption(saved);
  await page.locator("#load-sample-button").click();
  await page.locator("#confirm-modal-confirm").click();
  const language = page.getByLabel("Idioma del vocabulari");
  await expect(language).toHaveValue("es");
  await expect(page.locator("#lib-categories").getByRole("button", { name: "Animales", exact: true })).toBeVisible();
  await page.locator("#words-input").fill("sol\nluna\nmarte");
  await page.locator("#definition-mode").check();
  await page.reload();
  await expect(language).toHaveValue("es");
  await expect(page.locator("#teacher-pending-changes")).toBeVisible();
  await page.locator("#generate-button").click();
  await expect(page.locator("#teacher-preview-words")).toHaveAttribute("lang", "es");
  await expect(page.locator("#teacher-preview-words li").last()).toHaveText("Planeta rojizo del sistema solar.");
  await page.locator("#save-worksheet-button").click();
  await expect(page.locator("#confirm-modal-text")).toContainText(/El cielo · espanyol/i);
  await page.locator("#confirm-modal-confirm").click();
  await expect(select.locator("option[value^='sheet:']")).toHaveCount(1);
  await expect(select).toHaveValue(saved);
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("lang", "ca");
  await expect(language).toHaveValue("es");
  await expect(page.locator("#teacher-preview-words li")).toHaveCount(3);
});

test("a draft from before the language selector can finish an edit to its Spanish worksheet", async ({ page }) => {
  const form = {
    lang: "ca", title: "El cielo", words: "sol\nluna", difficulty: "easy", size: "8",
    timer: "0", hints: "-1", formTemplate: "", keepAccents: false, definitionMode: false,
  };
  const key = core.encodePuzzleConfig({
    ...form, lang: "es", timer: 0, hints: -1,
    gridRows: ["SOLXXXXX", "LUNAXXXX", ...Array(6).fill("XXXXXXXX")],
    placementPaths: ["0.0,0.1,0.2", "1.0,1.1,1.2,1.3"],
  });
  await page.addInitScript(({ form, key }) => {
    localStorage.setItem("word-search-activity-v1", JSON.stringify({ key, form, activeTab: "teacher" }));
    localStorage.setItem("word-search-draft-v1", JSON.stringify({ ...form, words: "sol\nmarte\nluna", definitionMode: true }));
  }, { form, key });
  await page.goto("/index.html");
  await expect(page.locator("html")).toHaveAttribute("lang", "ca");
  await expect(page.locator("#vocabulary-lang")).toHaveValue("es");
  await expect(page.locator("#words-input")).toHaveValue("sol\nmarte\nluna");
  await page.locator("#generate-button").click();
  await expect(page.locator("#teacher-preview-words li").nth(1)).toHaveText("Planeta rojizo del sistema solar.");
});

for (const end of ["expired", "finished"]) {
  test(`all pending words show their exact paths and keep the result after the game is ${end}`, async ({ page }) => {
    const config = {
      version: 3, title: "El cielo", words: "sol\nmarte\nzqx\nluna", lang: "es", difficulty: "hard",
      size: "8", timer: 300, hints: 0,
      gridRows: ["SOLXXXXX", "MARTEXXX", "XXXXXXQX", "ANULXXXZ", "XXXXXXXX", "XXXXXXXX", "XXXXXXXX", "XXXXXXXX"],
      placementPaths: ["0.0,0.1,0.2", "1.0,1.1,1.2,1.3,1.4", "3.7,2.6,1.5", "3.3,3.2,3.1,3.0"],
    };
    await installPausedClock(page);
    await page.goto(`/es.html#p=${encodeURIComponent(core.encodePuzzleConfig(config))}`);
    await startStudentSession(page);
    await solvePlacement(page, { cells: [{ row: 0, col: 0 }, { row: 0, col: 2 }] });
    await expect(page.locator("#progress-text")).toHaveText("1 / 4");
    if (end === "expired") {
      await page.clock.fastForward(300_000);
    } else {
      await page.locator("#finish-today-button").click();
      await page.locator("#confirm-modal-confirm").click();
    }
    const review = page.getByRole("button", { name: "Repasar las 3 pendientes" });
    await expect(review).toBeVisible();
    await page.reload();
    await startStudentSession(page);
    const readProgress = () => page.evaluate(() => localStorage.getItem("word-search-progress-v1"));
    const result = await readProgress();
    await review.press("Enter");
    for (const [i, word] of ["marte", "zqx", "luna"].entries()) {
      await expect(page.locator("#word-definition-title")).toHaveText(word);
      await expect(page.locator("#word-review-progress")).toHaveText(`Palabra ${i + 1} de 3`);
      const grid = page.locator("#word-review-grid");
      await expect(grid).toHaveText(config.gridRows.join(""));
      const marked = await grid.locator(".teacher-preview-cell").evaluateAll(cells => cells.flatMap((cell, index) =>
        cell.classList.contains("is-solution") ? [index] : []));
      const cells = core.parsePlacementCells(config.placementPaths[i + 1], word.length, 8);
      expect(marked).toEqual(cells.map(cell => cell.row * 8 + cell.col).sort((a, b) => a - b));
      if (word === "zqx") await expect(page.locator("#word-definition-text")).toBeHidden();
      await page.locator("#word-review-next").click();
    }
    await expect(review).toBeFocused();
    await page.locator("#completion-missing summary").click();
    const list = page.locator("#completion-missing-words");
    await expect(list.getByRole("button")).toHaveText(["marte", "zqx", "luna"]);
    const last = list.getByRole("button", { name: "luna" });
    await last.press("Enter");
    await expect(page.locator("#word-review-path")).toHaveText("De la fila 4, columna 4, a la fila 4, columna 1.");
    await page.keyboard.press("Escape");
    await expect(last).toBeFocused();
    expect(await readProgress()).toBe(result);
  });
}

test("the largest review board fits a narrow screen and announces the highlighted path", async ({ page }) => {
  const rows = Array(22).fill("X".repeat(22));
  rows[21] = "X".repeat(19) + "LOS";
  const key = core.encodePuzzleConfig({
    version: 3, title: "Sol", words: "sol", lang: "es", difficulty: "hard", size: "22",
    timer: 0, hints: 0, gridRows: rows, placementPaths: ["21.21,21.20,21.19"],
  });
  await page.setViewportSize({ width: 320, height: 568 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(`/es.html#p=${encodeURIComponent(key)}`);
  await startStudentSession(page);
  await page.locator("#finish-today-button").click();
  await page.locator("#confirm-modal-confirm").click();
  await page.getByRole("button", { name: "Repasar la palabra pendiente" }).click();
  const dialog = page.getByRole("dialog", { name: "sol", exact: true });
  await expect(dialog).toHaveAccessibleDescription(/De la fila 22, columna 22, a la fila 22, columna 20/);
  const grid = dialog.locator("#word-review-grid");
  await expect(grid.locator(".teacher-preview-cell")).toHaveCount(484);
  await expect(grid.locator(".is-solution")).toHaveCount(3);
  expect(await grid.evaluate(node => {
    const last = node.lastElementChild.lastElementChild.getBoundingClientRect();
    return node.scrollWidth <= node.clientWidth + 1 && last.right <= innerWidth && last.left >= 0;
  })).toBe(true);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await dialog.getByRole("button", { name: "Terminar repaso" }).click();
  await expect(page.locator("#review-words-button")).toBeFocused();
});

test("accent practice survives a draft, a template, printing, sharing and a pupil's reload", async ({ page, browser }) => {
  await page.addInitScript(() => {
    window.print = () => {};
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: {
      async writeText(text) { window.copiedActivity = text; },
    } });
  });
  await page.goto("/es.html");
  await page.locator("#title-input").fill("¿Lleva tilde?");
  await page.locator("#words-input").fill("te: Pronombre personal\nté: Infusión");
  const accentMode = page.getByRole("checkbox", { name: "Conservar las tildes" });
  await expect(accentMode).not.toBeChecked();
  await expect(page.locator("#words-count")).toContainText("1 palabra");
  await expect(accentMode).toHaveAccessibleDescription(/«te» y «té»/);
  await accentMode.check();
  await page.locator("#definition-mode").check();
  await expect(page.locator("#words-count")).toContainText("2 palabras");
  await page.reload();
  await expect(accentMode).toBeChecked();
  await page.locator(".sample-management summary").click();
  await page.locator("#save-sample-button").click();
  const select = page.locator("#sample-select");
  const template = await select.inputValue();
  await accentMode.uncheck();
  await select.selectOption(template);
  await page.locator("#load-sample-button").click();
  await page.locator("#confirm-modal-confirm").click();
  await expect(accentMode).toBeChecked();
  await expect(page.locator("#teacher-preview-words li")).toHaveText(["Pronombre personal", "Infusión"]);
  await page.locator("#teacher-print-button").click();
  const sheet = page.locator("#variant-print-root .variant-sheet");
  await expect(sheet.locator(".variant-grid")).toContainText("É");
  await expect(sheet.locator(".variant-instructions")).toContainText("hacia la derecha → o hacia abajo ↓");
  await page.evaluate(() => dispatchEvent(new Event("afterprint")));
  await page.locator("#teacher-print-solution-button").click();
  await expect(sheet.locator(".is-answer").filter({ hasText: "É" })).toHaveCount(1);
  await expect(sheet.locator(".variant-words li")).toHaveText(["te — Pronombre personal", "té — Infusión"]);
  await page.evaluate(() => dispatchEvent(new Event("afterprint")));
  await page.locator("#teacher-share-button").click();
  await expect.poll(() => page.evaluate(() => window.copiedActivity)).toContain("#p=");
  const url = await page.evaluate(() => window.copiedActivity);
  expect(new URL(url).pathname).toBe("/accents.html");
  await expect(page.locator("#accent-setup")).toBeVisible();
  const config = core.decodePuzzleConfig(new URLSearchParams(new URL(url).hash.slice(1)).get("p"));
  const { placements } = core.restorePuzzleSnapshot(config);
  expect(placements.map(p => p.wordId)).toEqual(["TE", "TÉ"]);
  const pupil = await browser.newPage({ reducedMotion: "reduce" });
  try {
    await pupil.goto(url);
    await startStudentSession(pupil);
    await expect(pupil.getByRole("grid")).toHaveAccessibleDescription(/hacia la derecha → o hacia abajo ↓/);
    await solvePlacement(pupil, placements[1]);
    await expect(pupil.locator("#progress-text")).toHaveText("1 / 2");
    await pupil.reload();
    await startStudentSession(pupil);
    await expect(pupil.locator("#word-list .is-found")).toContainText("té");
    await solvePlacement(pupil, placements[0]);
    await expect(pupil.locator("#progress-text")).toHaveText("2 / 2");
  } finally { await pupil.close(); }
});

test("strict spelling uses a library clue only for its actual accented spelling", async ({ page }) => {
  await page.goto("/index.html");
  await page.locator("#title-input").fill("Possessius i parts del cos");
  await page.locator("#words-input").fill("ma\nmà");
  await page.locator("#keep-accents").check();
  await page.locator("#definition-mode").check();
  await page.locator("#generate-button").click();
  await expect(page.locator("#words-input")).toHaveAttribute("aria-invalid", "true");
  await expect(page.locator("#words-feedback")).toContainText(/\bma\b/);
  await page.locator("#words-input").fill("ma: Possessiu de primera persona\nmà");
  await page.locator("#generate-button").click();
  await expect(page.locator("#teacher-preview-words li")).toHaveText(["Possessiu de primera persona", "Part del cos amb dits per agafar coses."]);
});

function worksheet(lang, word, row) {
  const gridRows = ["XXX", "XXX", "XXX"];
  gridRows[row] = word.toUpperCase();
  return { id: "shared:id", snapshot: core.encodePuzzleConfig({
    version: 3, title: "Tema 1", words: word, lang, difficulty: "easy", size: "3", timer: 0, hints: -1,
    gridRows, placementPaths: [`${row}.0,${row}.1,${row}.2`],
  }) };
}

test("all worksheet languages open, replace, delete and undo from one menu even with identical old IDs", async ({ page }) => {
  const backup = {
    ca: [worksheet("es", "sol", 0), { id: "template", title: "Plantilla catalana", words: "gat\ngos" }],
    es: [worksheet("ca", "cel", 1)],
    en: [worksheet("es", "mar", 2)],
  };
  await page.goto("/en.html");
  await page.locator("#import-samples-input").setInputFiles({
    name: "fichas.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(backup)),
  });
  const select = page.locator("#sample-select");
  const sheets = select.locator("optgroup[label='My worksheets'] option");
  await expect(sheets).toHaveText(["Tema 1 · Spanish (1)", "Tema 1 · Catalan", "Tema 1 · Spanish (2)"]);
  await expect(select.getByRole("option", { name: "Plantilla catalana" })).toHaveCount(0);
  await select.selectOption({ label: "Tema 1 · Spanish (1)" });
  await page.getByRole("button", { name: "Open worksheet" }).click();
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  await expect(page.locator("#teacher-preview-words")).toHaveAttribute("lang", "es");
  await expect(page.locator("#teacher-preview-words")).toHaveText("sol");
  await page.locator("#save-worksheet-button").click();
  await expect(page.locator("#confirm-modal-text")).toContainText("Tema 1 · Spanish (1)");
  await page.locator("#confirm-modal-confirm").click();
  await expect(sheets).toHaveCount(3);
  await page.locator("#delete-sample-button").click();
  await expect(sheets).toHaveText(["Tema 1 · Catalan", "Tema 1 · Spanish"]);
  await page.locator("#sample-undo-button").click();
  await expect(select.locator("option:checked")).toHaveText("Tema 1 · Spanish (1)");
  await page.reload();
  await select.selectOption({ label: "Tema 1 · Spanish (2)" });
  await page.getByRole("button", { name: "Open worksheet" }).click();
  await page.locator("#confirm-modal-confirm").click();
  await expect(page.locator("#teacher-preview-words")).toHaveText("mar");
  await page.locator('[data-lang="ca"]').click();
  await expect(select.locator("optgroup[label='Les meves fitxes'] option")).toHaveCount(3);
  await expect(select.locator("option:checked")).toHaveText(/Tema 1 · espanyol \(2\)/i);
  await expect(select.getByRole("option", { name: "Plantilla catalana" })).toHaveCount(1);
});

for (const [file, preset, directions] of [
  ["index", "inicial", "Busca cap a la dreta → o cap avall ↓."],
  ["es", "mitja", "Busca hacia la derecha →, hacia abajo ↓ o en diagonal hacia abajo y a la derecha ↘."],
  ["en", "dificil", "Look across, up and down, and diagonally, in either direction."],
]) {
  test(`${file} pupils see the allowed search directions on the grid and on every worksheet model`, async ({ page }) => {
    await page.goto(`/${file}.html`);
    await page.locator("#title-input").fill("Classe");
    await page.locator("#words-input").fill("mes\nmés");
    await page.locator("#keep-accents").check();
    await page.locator(`[data-preset="${preset}"]`).click();
    await page.locator("#generate-button").click();
    await page.locator("#teacher-variants-button").click();
    await page.locator("#variants-prepare").click();
    await expect(page.locator("#variants-print")).toBeEnabled();
    const models = page.locator("#variants-preview .variant-sheet");
    await expect(models).toHaveCount(2);
    for (const model of await models.all()) {
      await expect(model.locator(".variant-instructions")).toContainText(directions);
      await expect(model.locator(".variant-cell").filter({ hasText: /^É$/ })).toHaveCount(preset === "inicial" ? 1 : 2);
    }
    await page.locator("#variants-close").click();
    await page.locator("#teacher-open-student-button").click();
    await startStudentSession(page);
    await expect(page.locator("#board-instructions")).toContainText(directions);
    await page.emulateMedia({ media: "print" });
    await expect(page.locator("#print-instructions")).toBeVisible();
    await expect(page.locator("#print-instructions")).toContainText(directions);
  });
}
