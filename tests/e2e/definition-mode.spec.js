const { test, expect } = require("@playwright/test");
const core = require("../../core.js");
const { installPausedClock, startStudentSession, solvePlacement, unlockTeacherView, waitForOfflineControl } = require("./helpers");

const sunClue = "Estrella que nos da luz y calor.";
const moonClue = "Satélite que gira alrededor de la Tierra.";

function sharedActivity({ firstClue = sunClue, ...settings } = {}) {
  const key = core.encodePuzzleConfig({
    title: "El cielo", words: `sol: ${firstClue}\nluna: ${moonClue}`, definitionMode: true,
    lang: "es", size: "8", difficulty: "easy", hints: 3, timer: 0,
    gridRows: ["SOLXXXXX", "LUNAXXXX", ...Array(6).fill("XXXXXXXX")],
    placementPaths: ["0.0,0.1,0.2", "1.0,1.1,1.2,1.3"],
    ...settings,
  });
  return `/es.html#p=${encodeURIComponent(key)}`;
}

function installSpanishVoice() {
  Object.defineProperty(window, "speechSynthesis", { configurable: true, value: {
    getVoices: () => [{ lang: "es-ES", name: "Mónica", localService: true }],
    speak(utterance) { window.spokenClue = utterance.text; },
    cancel() {},
  } });
  window.SpeechSynthesisUtterance = class { constructor(text) { this.text = text; } };
}

test.beforeEach(async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
});

test("teachers can recover a definition draft, check missing clues and share the exact reviewed activity", async ({ page, browser }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: {
      async writeText(text) { window.copiedActivity = text; },
    } });
  });
  await page.goto("/es.html");
  const mode = page.getByRole("checkbox", { name: "Jugar por definiciones" });
  const words = page.locator("#words-input");
  await expect(mode).not.toBeChecked();
  await page.locator("#title-input").fill("El cielo");
  await words.fill(`sol: ${sunClue}\nluna\npúlsar`);
  await mode.focus();
  await mode.press("Space");
  await page.locator("#generate-button").click();
  await expect(words).toBeFocused();
  await expect(words).toHaveAttribute("aria-invalid", "true");
  await expect(page.locator("#words-feedback")).toHaveText("Añade una definición para púlsar.");
  await page.reload();
  await expect(mode).toBeChecked();
  await words.fill(`sol: ${sunClue}\nluna`);
  await page.locator("#generate-button").click();
  const preview = page.locator("#teacher-preview-words li");
  await expect(preview).toHaveText([sunClue, moonClue]);
  await page.locator("#teacher-preview-solution").click();
  await expect(preview).toHaveText([`sol — ${sunClue}`, `luna — ${moonClue}`]);
  const share = page.locator("#teacher-share-button");
  await mode.uncheck();
  await expect(share).toBeDisabled();
  await mode.check();
  await share.click();
  await expect.poll(() => page.evaluate(() => window.copiedActivity)).toContain("#p=");
  const url = await page.evaluate(() => window.copiedActivity);
  const pupil = await browser.newPage();
  try {
    await pupil.goto(url);
    await startStudentSession(pupil);
    await expect(pupil.locator("#word-list button")).toHaveText([sunClue, moonClue]);
    expect(await pupil.locator("#puzzle-grid .grid-cell").allTextContents()).toEqual(
      await page.locator("#teacher-preview-grid .teacher-preview-cell").allTextContents()
    );
  } finally {
    await pupil.close();
  }
});

test("reading, listening and both hint stages keep the answer hidden until it is found, including after reload", async ({ page }) => {
  await page.addInitScript(installSpanishVoice);
  await page.goto(sharedActivity());
  await expect(page.locator("#student-start-text")).toContainText("Lee una definición");
  await expect(page.locator("#selection-demo")).toBeHidden();
  await startStudentSession(page);
  const sun = page.locator("#word-list button").first();
  await expect(sun).toHaveAccessibleName(sunClue);
  await sun.click();
  await expect(page.getByRole("dialog", { name: "¿Qué palabra es?" })).toBeVisible();
  await page.locator("#word-definition-listen").click();
  expect(await page.evaluate(() => window.spokenClue)).toBe(sunClue);
  await page.keyboard.press("Escape");
  await page.locator("#hint-button").click();
  await expect(page.getByRole("combobox", { name: "¿Con qué definición necesitas ayuda?" })).toBeVisible();
  await expect(page.locator("#hint-word-select option")).toHaveText([sunClue, moonClue]);
  await page.locator("#hint-start-button").click();
  const hint = page.locator("#active-hint-text");
  await expect(hint).toHaveText(`${sunClue} · La primera letra está en la fila 1, columna 1.`);
  await page.locator("#active-hint-direction").click();
  await expect(hint).toContainText("hacia la derecha");
  await page.reload();
  await startStudentSession(page);
  await expect(hint).toContainText(sunClue);
  await expect(hint).not.toContainText(/\bsol\b/i);
  await solvePlacement(page, { cells: [{ row: 0, col: 0 }, { row: 0, col: 2 }] });
  await expect(sun).toContainText(`sol — ${sunClue}`);
  await expect(page.locator("#word-list button").last()).toHaveText(moonClue);
  await page.reload();
  await startStudentSession(page);
  await expect(page.locator("#progress-text")).toHaveText("1 / 2");
  await expect(sun).toContainText(`sol — ${sunClue}`);
  await unlockTeacherView(page);
  await page.locator('[data-lang="en"]').click();
  await page.locator("#teacher-open-student-button").click();
  await expect(page.locator("#word-bank-label")).toHaveText("Definitions");
  await page.locator("#word-list button").last().click();
  await expect(page.getByRole("dialog", { name: "What’s the word?" })).toBeVisible();
  await expect(page.locator("#word-definition-text")).toHaveAttribute("lang", "es");
  await expect(page.locator("#word-definition-text")).toHaveText(moonClue);
  await page.locator("#word-definition-close").click();
  await page.locator("#hint-button").click();
  await page.locator("#hint-start-button").click();
  await expect(page.locator("#active-hint-clue")).toHaveAttribute("lang", "es");
  await expect(page.locator("#active-hint-clue")).toContainText(moonClue);
  await expect(page.locator("#active-hint-instruction")).toHaveText("The first letter is in row 2, column 1.");
});

for (const found of [0, 1]) {
  test(`an expired definition activity at ${found}/2 reviews the missed words without changing the result`, async ({ page }) => {
    await page.addInitScript(installSpanishVoice);
    await installPausedClock(page);
    await page.goto(sharedActivity({ timer: 300 }));
    await startStudentSession(page);
    if (found) await solvePlacement(page, { cells: [{ row: 0, col: 0 }, { row: 0, col: 2 }] });
    await page.clock.fastForward(300_000);
    await expect(page.locator("#completion-review-note")).toContainText("que te faltaron");
    await page.reload();
    await startStudentSession(page);
    const savedResult = () => page.evaluate(() => localStorage.getItem("word-search-progress-v1"));
    const before = await savedResult();
    const review = page.getByRole("button", { name: found ? "Repasar la palabra pendiente" : "Repasar las 2 pendientes" });
    await review.press("Enter");
    const pending = found ? [["luna", moonClue]] : [["sol", sunClue], ["luna", moonClue]];
    for (const [index, [answer, clue]] of pending.entries()) {
      await expect(page.locator("#word-definition-title")).toHaveText(answer);
      await expect(page.locator("#word-definition-text")).toHaveText(clue);
      await expect(page.locator("#word-review-progress")).toHaveText(`Palabra ${index + 1} de ${pending.length}`);
      await expect(page.locator("#word-definition-found")).toBeHidden();
      await expect(page.locator("#word-definition-search")).toBeHidden();
      await page.locator("#word-definition-listen").click();
      expect(await page.evaluate(() => window.spokenClue)).toBe(`${answer}. ${clue}`);
      await page.locator("#word-review-next").click();
    }
    await expect(review).toBeFocused();
    await expect(page.locator("#progress-text")).toHaveText(`${found} / 2`);
    expect(await savedResult()).toBe(before);
    await page.locator("#play-again-button").click();
    await startStudentSession(page);
    await expect(page.locator("#word-list button")).toHaveText([sunClue, moonClue]);
  });
}

test("a pupil can go from a definition to the current cell with the keyboard and zero hints", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(sharedActivity({ hints: 0 }));
  await startStudentSession(page);
  const grid = page.getByRole("grid");
  await grid.locator('[tabindex="0"]').press("ArrowRight");
  const moon = page.getByRole("button", { name: moonClue, exact: true });
  await moon.press("Enter");
  const search = page.getByRole("button", { name: "Buscar en el tablero" });
  await expect(search).toBeFocused();
  await page.keyboard.press("Enter");
  const caption = page.locator("#grid-definition");
  await expect(caption).toHaveText(moonClue);
  await expect(caption).toHaveAttribute("lang", "es");
  await expect(caption).toBeInViewport({ ratio: 1 });
  await expect(grid).toHaveAccessibleDescription(new RegExp(moonClue));
  await expect(grid.locator('[data-row="0"][data-col="1"]')).toBeFocused();
  await expect(grid.locator(".is-hint")).toHaveCount(0);
  await expect(page.locator("#hint-button")).toBeHidden();
  await page.reload();
  await startStudentSession(page);
  await expect(caption).toHaveText(moonClue);
  await solvePlacement(page, { cells: [{ row: 0, col: 0 }, { row: 0, col: 2 }] });
  await expect(caption).toBeVisible();
  await solvePlacement(page, { cells: [{ row: 1, col: 0 }, { row: 1, col: 3 }] });
  await expect(caption).toBeHidden();
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem("word-search-progress-v1")));
  expect(saved.hintsRemaining).toBe(0);
  expect(saved.hintStages).toEqual({});
  expect(saved.boardDefinitionWordId).toBeNull();
});

test("changing between a definition and a positional hint displays only the chosen help", async ({ page }) => {
  await page.goto(sharedActivity());
  await startStudentSession(page);
  await page.getByRole("button", { name: sunClue, exact: true }).click();
  await page.getByRole("button", { name: "Pista para esta palabra" }).click();
  await expect(page.locator("#active-hint-text")).toContainText(sunClue);
  await page.getByRole("button", { name: moonClue, exact: true }).click();
  await page.getByRole("button", { name: "Buscar en el tablero" }).click();
  await expect(page.locator("#grid-definition")).toHaveText(moonClue);
  await expect(page.locator("#active-hint")).toBeHidden();
  await expect(page.locator(".grid-cell.is-hint")).toHaveCount(0);
  await expect(page.locator("#hint-button")).toHaveText("Pista (2)");
  await page.keyboard.press("h");
  await expect(page.locator("#hint-word-select")).toHaveValue("LUNA");
  await page.locator("#hint-start-button").click();
  await expect(page.locator("#grid-definition")).toBeHidden();
  await expect(page.locator("#active-hint-text")).toContainText(moonClue);
  await expect(page.locator("#hint-button")).toHaveText("Pista (1)");
});

test("a long definition stays in view while the focused cell crosses a tall board", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 480 });
  const firstClue = "Es la estrella que podemos ver durante el día. Su luz llega a nuestro planeta y ayuda a las plantas a crecer.";
  await page.goto(sharedActivity({ firstClue, size: "16", hints: 0,
    gridRows: ["SOL".padEnd(16, "X"), "LUNA".padEnd(16, "X"), ...Array(14).fill("X".repeat(16))] }));
  await startStudentSession(page);
  await page.getByRole("button", { name: firstClue, exact: true }).click();
  await page.getByRole("button", { name: "Buscar en el tablero" }).click();
  for (const [direction, row] of [["ArrowDown", 15], ["ArrowUp", 0]]) {
    for (let step = 0; step < 15; step++) await page.keyboard.press(direction);
    const cell = page.locator(`#puzzle-grid [data-row="${row}"][data-col="0"]`);
    await expect(cell).toBeFocused();
    await expect(cell).toBeInViewport({ ratio: 1 });
    await expect(page.locator("#grid-definition")).toBeInViewport({ ratio: 1 });
    expect(await cell.evaluate(node => {
      const { x, y, width, height } = node.getBoundingClientRect();
      return document.elementFromPoint(x + width / 2, y + height / 2) === node;
    })).toBe(true);
  }
});

test("single and variant worksheets use definitions while their answer keys pair each clue with its word", async ({ page, browserName }) => {
  await page.addInitScript(() => { window.print = () => {}; });
  await page.goto(sharedActivity());
  await startStudentSession(page);
  await solvePlacement(page, { cells: [{ row: 0, col: 0 }, { row: 0, col: 2 }] });
  await page.evaluate(() => window.dispatchEvent(new Event("beforeprint")));
  const root = page.locator("#variant-print-root");
  await expect(root.locator(".variant-words li")).toHaveText([sunClue, moonClue]);
  await page.evaluate(() => window.dispatchEvent(new Event("afterprint")));
  await unlockTeacherView(page);
  await page.locator("#teacher-print-button").click();
  await expect(root.locator(".variant-instructions")).toContainText("Lee cada definición");
  await expect(root.locator(".variant-words li")).toHaveText([sunClue, moonClue]);
  await page.evaluate(() => window.dispatchEvent(new Event("afterprint")));
  await page.locator("#teacher-print-solution-button").click();
  await expect(root.locator(".variant-words li")).toHaveText([`sol — ${sunClue}`, `luna — ${moonClue}`]);
  await page.evaluate(() => window.dispatchEvent(new Event("afterprint")));
  await page.locator("#teacher-variants-button").click();
  await page.locator("#variants-prepare").click();
  await page.locator("#variants-print").click();
  const sheets = root.locator(".variant-sheet");
  await expect(sheets).toHaveCount(4);
  for (const index of [0, 1]) {
    await expect(sheets.nth(index).locator("li")).toHaveText([sunClue, moonClue]);
    await expect(sheets.nth(index + 2).locator("li")).toHaveText([`sol — ${sunClue}`, `luna — ${moonClue}`]);
  }
  if (browserName === "chromium") {
    const pdf = await page.pdf({ preferCSSPageSize: true });
    expect(pdf.toString("latin1").match(/\/Type\s*\/Page\b/g)).toHaveLength(4);
  }
});

test("saved examples keep their mode and library clues, and a regular example returns to the word list", async ({ page }) => {
  await page.goto("/index.html");
  await page.locator("#title-input").fill("Animals del pati");
  await page.locator("#words-input").fill("gat\ngos\ncolom: Ocell que parrupa.");
  const mode = page.getByRole("checkbox", { name: "Jugar amb definicions" });
  await mode.check();
  await page.locator(".sample-management summary").click();
  await page.locator("#save-sample-button").click();
  const select = page.locator("#sample-select");
  await expect(select).toHaveValue(/^custom:/);
  await page.reload();
  await mode.uncheck();
  await select.selectOption({ label: "Animals del pati" });
  await page.locator("#load-sample-button").click();
  await page.locator("#confirm-modal-confirm").click();
  await expect(mode).toBeChecked();
  await expect(page.locator("#teacher-preview-words li")).toHaveText([
    "Animal domèstic que miola.", "Animal domèstic que lladra.", "Ocell que parrupa.",
  ]);
  await select.selectOption("builtin:0");
  await page.locator("#load-sample-button").click();
  await page.locator("#confirm-modal-confirm").click();
  await expect(mode).not.toBeChecked();
  await expect(page.locator("#teacher-preview-words li").first()).toHaveText("gos");
});

test("long clues fit a phone screen and the activity continues offline @chromium", async ({ page, context }) => {
  const longClue = "Una estrella " + "a".repeat(145);
  await page.setViewportSize({ width: 320, height: 740 });
  await page.goto(sharedActivity({ firstClue: longClue }));
  await waitForOfflineControl(page);
  await context.setOffline(true);
  await page.reload();
  await startStudentSession(page);
  await page.locator("#word-list button").first().click();
  const dialog = page.locator(".word-definition-modal-content");
  await expect(page.locator("#word-definition-text")).toHaveText(longClue);
  expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  await page.locator("#word-definition-close").click();
  await page.locator("#hint-button").click();
  await page.locator("#hint-start-button").click();
  await expect(page.locator("#active-hint-text")).toContainText(longClue);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await solvePlacement(page, { cells: [{ row: 1, col: 0 }, { row: 1, col: 3 }] });
  await page.reload();
  await startStudentSession(page);
  await expect(page.locator("#progress-text")).toHaveText("1 / 2");
  await expect(page.locator("#word-list button").first()).toHaveAccessibleName(longClue);
  await expect(page.locator("#active-hint-text")).toContainText(longClue);
});

test("a paused pupil can finish with zero matches and review the missing answers without a form", async ({ page }) => {
  await installPausedClock(page);
  await page.goto(sharedActivity({ timer: 300, hints: 0 }));
  await startStudentSession(page);
  await page.clock.runFor(10_000);
  await page.locator("#pause-button").click();
  await page.locator("#finish-today-button").click();
  await page.locator("#confirm-modal-confirm").click();
  await expect(page.locator("#completion-message-title")).toHaveText("Has terminado por hoy");
  await expect(page.locator("#send-results-button")).toBeHidden();
  await page.locator("#completion-missing summary").click();
  await expect(page.locator("#completion-missing-words button")).toHaveText(["sol", "luna"]);
  await page.locator("#review-words-button").click();
  await expect(page.locator("#word-definition-title")).toHaveText("sol");
  await page.locator("#word-review-next").click();
  await expect(page.locator("#word-definition-title")).toHaveText("luna");
  await page.locator("#word-review-next").click();
  await page.clock.runFor(360_000);
  await expect(page.locator("#timer-display")).toHaveText("04:50");
});

for (const [lang, word, colors, fruits, colorClue, fruitClue] of [
  ["ca", "taronja", "Colors", "Fruites", "Color que obtens quan barreges pintura vermella i groga.", /^Fruita que se separa/],
  ["es", "naranja", "Colores", "Frutas", "Color que obtienes al mezclar pintura roja y amarilla.", /^Fruta que se separa/],
  ["en", "orange", "Colours", "Fruits", "The colour you get when you mix red and yellow paint.", /^A fruit with segments/],
]) {
  test(`${lang} library clues follow the selected category on the board, printed sheet and shared link`, async ({ page, browser }) => {
    await page.addInitScript(() => {
      window.print = () => {};
      Object.defineProperty(navigator, "clipboard", { configurable: true, value: {
        async writeText(text) { window.copiedActivity = text; },
      } });
    });
    await page.goto(`/${lang === "ca" ? "index" : lang}.html`);
    await page.locator("#title-input").fill(colors);
    const categories = page.locator("#lib-categories");
    const orange = page.locator("#lib-results").getByRole("button", { name: word, exact: true });
    await categories.getByRole("button", { name: fruits, exact: true }).click();
    await orange.click();
    await page.locator("#definition-mode").check();
    await page.locator("#generate-button").click();
    await expect(page.locator("#teacher-preview-words li")).toHaveText(fruitClue);
    await page.locator("#clear-words-button").click();
    await categories.getByRole("button", { name: colors, exact: true }).click();
    await orange.click();
    await page.locator("#generate-button").click();
    await expect(page.locator("#teacher-preview-words li")).toHaveText(colorClue);
    await page.locator("#teacher-print-button").click();
    await expect(page.locator("#variant-print-root .variant-words li")).toHaveText(colorClue);
    await page.evaluate(() => window.dispatchEvent(new Event("afterprint")));
    await page.locator("#teacher-share-button").click();
    await expect.poll(() => page.evaluate(() => window.copiedActivity)).toContain("#p=");
    const pupil = await browser.newPage({ reducedMotion: "reduce" });
    try {
      await pupil.goto(await page.evaluate(() => window.copiedActivity));
      await startStudentSession(pupil);
      await expect(pupil.locator("#word-list button")).toHaveText(colorClue);
    } finally { await pupil.close(); }
  });
}

test("a single worksheet with long definitions flows onto additional A4 pages @chromium", async ({ page }) => {
  const clue = "Busca la palabra que corresponde a la descripción. ".repeat(3).trim();
  const words = Array.from({ length: 30 }, (_, i) => {
    const word = "w" + String.fromCharCode(97 + Math.floor(i / 26), 97 + i % 26);
    return `${word}: ${clue} ${i + 1}`;
  });
  await page.goto("/es.html");
  await page.locator("#title-input").fill("Cuaderno de definiciones");
  await page.locator("#words-input").fill(words.join("\n"));
  await page.locator("#definition-mode").check();
  await page.locator("#advanced-settings-details summary").click();
  await page.locator("#size-input").selectOption("16");
  await page.locator("#generate-button").click();
  await page.evaluate(() => { window.print = () => {}; });
  await page.locator("#teacher-print-button").click();
  const entries = page.locator("#variant-print-root .variant-words li");
  await expect(entries).toHaveCount(30);
  await expect(entries.last()).toHaveText(`${clue} 30`);
  const pdf = await page.pdf({ preferCSSPageSize: true });
  expect(pdf.toString("latin1").match(/\/Type\s*\/Page\b/g).length).toBeGreaterThan(1);
});
