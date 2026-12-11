const { test, expect } = require("@playwright/test");

const core = require("../../core.js");
const {
  generatePuzzle,
  startStudentSession,
  openTeacherTools,
  getGridLetters,
  solvePlacement,
} = require("./helpers");

function createSharedPuzzlePath({
  title = "Animals del mar",
  wordsText = "balena\ndofi\npeix\ntauro",
  size = "auto",
  difficulty = "easy",
  timer = 0,
  hints = 3,
  random = () => 0,
} = {}) {
  const words = core.parseWords(wordsText).words;
  const puzzle = core.buildPuzzleData(words, size, difficulty, {
    title,
    requestedSize: size,
    timerDuration: timer,
    hintsAllowed: hints,
    sourceLang: "ca",
  }, { random });
  const encoded = core.encodePuzzleConfig({
    version: core.SHARED_PUZZLE_VERSION,
    title,
    words: wordsText,
    difficulty,
    size,
    lang: "ca",
    timer,
    hints,
    formTemplate: "",
    gridRows: core.serializeGridRows(puzzle.grid),
    placementPaths: puzzle.placements.map(placement => core.serializePlacementCells(placement.cells)),
  });

  return {
    path: `/index.html?p=${encodeURIComponent(encoded)}`,
    puzzle,
  };
}

test("manual sharing shows the activity link and only a clipboard write reports a copy", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "share", { configurable: true, value: undefined });
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: {
      async writeText() {
        if (!window.allowCopy) throw new DOMException("Permission denied", "NotAllowedError");
      },
    } });
  });
  await generatePuzzle(page, { timer: "0", openStudent: false });
  await page.locator('[data-lang="es"]').click();
  const button = page.locator("#teacher-share-button");
  const status = page.locator("#status-message");
  await page.evaluate(() => { window.allowCopy = true; });
  await button.click();
  await expect(button).toHaveText("¡Enlace copiado!");
  await page.evaluate(() => { window.allowCopy = false; });
  for (const action of ["dismiss", "accept"]) {
    const dialogPromise = page.waitForEvent("dialog");
    const click = button.click();
    const dialog = await dialogPromise;
    const link = dialog.defaultValue();
    await dialog[action]();
    await click;
    expect(dialog.message()).toBe("Copia este enlace para compartir la actividad.");
    expect(core.decodePuzzleConfig(new URLSearchParams(new URL(link).hash.slice(1)).get("p")).title).toBe("Animals del mar");
    await expect(button).toHaveText("Compartir");
    await expect(status).not.toContainText("copiado");
    await expect(status).not.toHaveClass(/is-success/);
  }
});

test("shared links reopen the exact same puzzle", async ({ browser, page }) => {
  await page.addInitScript(() => {
    window.__copiedText = "";
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText(text) {
          window.__copiedText = text;
          return Promise.resolve();
        },
      },
    });
  });

  await generatePuzzle(page);
  await startStudentSession(page);

  const originalGrid = await getGridLetters(page);
  const originalWords = await page.locator("#word-list .word-item").allTextContents();

  await openTeacherTools(page);
  await page.locator("#share-button").click();

  await expect.poll(
    () => page.evaluate(() => window.__copiedText || ""),
    { timeout: 3_000 }
  ).toContain("#p=");
  const sharedUrl = await page.evaluate(() => window.__copiedText);

  const context = await browser.newContext();
  const reopenedPage = await context.newPage();
  await reopenedPage.goto(sharedUrl);

  await expect(reopenedPage.locator("#student-start-overlay")).toBeVisible();
  await expect(reopenedPage.locator("#board-title")).toHaveText("Animals del mar");
  await expect(reopenedPage.locator("#student-start-timer")).toHaveText("5 min");
  expect(await getGridLetters(reopenedPage)).toEqual(originalGrid);
  expect(await reopenedPage.locator("#word-list .word-item").allTextContents()).toEqual(originalWords);

  await context.close();
});

test("student progress does not leak across different shared snapshots", async ({ browser }) => {
  const context = await browser.newContext();
  const page = await context.newPage();
  const firstShare = createSharedPuzzlePath({ random: () => 0 });
  const secondShare = createSharedPuzzlePath({ random: () => 0.5 });

  await page.goto(firstShare.path);
  await startStudentSession(page);
  await solvePlacement(page, firstShare.puzzle.placements[0]);
  await expect(page.locator("#progress-text")).toHaveText("1 / 4");

  const reopened = await context.newPage();
  await reopened.goto(secondShare.path);
  await expect(reopened.locator("#student-start-overlay")).toBeVisible();
  await expect(reopened.locator("#progress-text")).toHaveText("0 / 4");

  await context.close();
});

test("spent hints resume after reopening the shared link", async ({ browser }) => {
  const context = await browser.newContext();
  const page = await context.newPage();
  const shared = createSharedPuzzlePath({ hints: 3 });

  await page.goto(shared.path);
  await startStudentSession(page);
  await page.locator("#hint-button").click();
  await page.locator("#hint-start-button").click();
  await expect(page.locator("#hint-button")).toHaveText("Pista (2)");

  const reopened = await context.newPage();
  await reopened.goto(shared.path);
  await expect(reopened.locator("#student-start-overlay")).toBeVisible();
  await startStudentSession(reopened);
  await expect(reopened.locator("#hint-button")).toHaveText("Pista (2)");

  await context.close();
});

test("student progress resumes after reopening the shared link", async ({ browser }) => {
  const initScript = () => {
    Math.random = () => 0;
    window.__copiedText = "";
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText(text) { window.__copiedText = text; return Promise.resolve(); },
      },
    });
  };

  // Same context for both pages so they share origin localStorage.
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.addInitScript(initScript);

  await generatePuzzle(page, { words: "balena\ndofi\npeix\ntauro", timer: "0" });
  await startStudentSession(page);

  await openTeacherTools(page);
  await page.locator("#share-button").click();
  await expect.poll(
    () => page.evaluate(() => window.__copiedText || ""),
    { timeout: 3_000 }
  ).toContain("#p=");
  const sharedUrl = await page.evaluate(() => window.__copiedText);

  // Solve one of the four words.
  const words = core.parseWords("balena\ndofi\npeix\ntauro").words;
  const puzzle = core.buildPuzzleData(words, "auto", "easy", { title: "Animals del mar" }, { random: () => 0 });
  await solvePlacement(page, puzzle.placements[0]);
  await expect(page.locator("#progress-text")).toHaveText("1 / 4");

  // Reopen the same link: progress is restored before the student even starts.
  const reopened = await context.newPage();
  await reopened.addInitScript(initScript);
  await reopened.goto(sharedUrl);
  await expect(reopened.locator("#student-start-overlay")).toBeVisible();
  await expect(reopened.locator("#progress-text")).toHaveText("1 / 4");

  // Starting over clears the saved progress.
  await expect(reopened.locator("#student-start-button")).toHaveText("Continuar");
  await reopened.locator("#student-start-button").click();
  await reopened.getByRole("button", { name: "Reiniciar joc" }).click();
  await reopened.getByRole("button", { name: "Sí, continuar" }).click();
  await expect(reopened.locator("#progress-text")).toHaveText("0 / 4");

  await context.close();
});

test("hint highlights the expected cell and decrements the counter", async ({ page }) => {
  const wordsText = "balena\ndofi\npeix";
  await page.addInitScript(() => {
    Math.random = () => 0;
  });

  await generatePuzzle(page, { words: wordsText, timer: "0", hints: "3" });
  await startStudentSession(page);

  const words = core.parseWords(wordsText).words;
  const puzzle = core.buildPuzzleData(words, "auto", "easy", { title: "Animals del mar" }, { random: () => 0 });
  // The child chooses which word needs help.
  const shortest = puzzle.placements.reduce((best, candidate) => (
    candidate.cells.length < best.cells.length ? candidate : best
  ));
  const hintedCell = shortest.cells[0];

  await page.locator("#hint-button").click();
  await page.locator("#hint-word-select").selectOption(shortest.wordId);
  await page.locator("#hint-start-button").click();

  await expect(page.locator("#hint-button")).toHaveText("Pista (2)");
  await expect(page.locator(`[data-row="${hintedCell.row}"][data-col="${hintedCell.col}"]`)).toHaveClass(/is-hint/);
  // Naming the word is what makes a hint worth spending.
  await expect(page.locator("#board-status")).toContainText(shortest.display);
});

test("student name modal and send results use the configured form URL", async ({ page }) => {
  const wordsText = "balena\ndofi\npeix";
  const formTemplate = "https://docs.google.com/forms/d/e/test/viewform?entry.10=Nom&entry.20=Cognoms&entry.30=Resultat&entry.40=Tema";
  const runtimeErrors = [];

  await page.setViewportSize({ width: 1366, height: 768 });
  await page.addInitScript(() => {
    Math.random = () => 0;
    window.__openedUrls = [];
    window.open = (...args) => {
      window.__openedUrls.push(args);
      return null;
    };
  });
  page.on("pageerror", error => runtimeErrors.push(error.message));
  page.on("console", message => {
    if (message.type() === "error") runtimeErrors.push(message.text());
  });

  await generatePuzzle(page, { words: wordsText, timer: "0", hints: "0", formTemplate });

  await expect(page.locator("#student-name-modal")).toBeHidden();
  await expect(page.locator("#student-start-overlay")).toBeVisible();

  await startStudentSession(page);

  const words = core.parseWords(wordsText).words;
  const puzzle = core.buildPuzzleData(words, "auto", "easy", { title: "Animals del mar" }, { random: () => 0 });

  for (let index = 0; index < puzzle.placements.length; index++) {
    if (index === 0) {
      await expect(page.locator("#word-list .word-item").first().locator(".check-icon")).toBeHidden();
    }
    await solvePlacement(page, puzzle.placements[index]);
    await expect(page.locator("#word-list .word-item.is-found")).toHaveCount(index + 1);
  }
  await expect(page.locator("#word-list .word-item.is-found").first().locator(".check-icon")).toBeVisible();

  await expect(page.locator("#completion-message")).toBeVisible();
  await expect(page.locator("#completion-message")).toBeInViewport();
  await expect(page.locator("#send-results-button")).toBeVisible();
  await expect(page.locator("#send-results-button")).toBeInViewport();
  await expect.poll(() => page.evaluate(() => document.activeElement?.id || "")).toBe("send-results-button");
  expect(runtimeErrors).toEqual([]);

  await page.locator("#send-results-button").click();

  // The name is only asked for here, once there is a result worth sending.
  await expect(page.locator("#student-name-modal")).toBeVisible();
  await expect(page.getByLabel("Cognoms (opcional)")).toBeVisible();
  await page.locator("#student-nom-input").fill("Ada");
  await page.locator("#student-cognoms-input").fill("Lovelace");
  await page.getByRole("button", { name: "Continuar" }).click();
  await expect(page.locator("#student-name-modal")).toBeHidden();

  const openedUrl = await page.evaluate(() => window.__openedUrls[0]?.[0] || "");
  const url = new URL(openedUrl);
  expect(url.searchParams.get("entry.10")).toBe("Ada");
  expect(url.searchParams.get("entry.20")).toBe("Lovelace");
  // Score, play time and clues used share the teacher's single result field.
  expect(url.searchParams.get("entry.30")).toMatch(/^3\/3 · \d{2}:\d{2} · 0 pistes$/);
  expect(url.searchParams.get("entry.40")).toBe("Animals del mar");
});

test("malformed or corrupted shared URLs fall back to the teacher view", async ({ page }) => {
  await page.goto("/index.html?p=not-a-valid-payload");
  await expect(page.getByRole("heading", { name: "Crea la teva sopa" })).toBeVisible();

  const corruptedUrl = "/index.html?p=" + encodeURIComponent(core.encodePuzzleConfig({
    version: core.SHARED_PUZZLE_VERSION,
    title: "Trencat",
    words: "balena\ndofi\npeix",
    difficulty: "easy",
    size: "10",
    lang: "ca",
    timer: 0,
    hints: 0,
    formTemplate: "",
    gridRows: ["ABC", "DEF", "GHI"],
    placementPaths: ["0.0,0.1,0.2"],
  }));

  await page.goto(corruptedUrl);
  await expect(page.getByRole("heading", { name: "Crea la teva sopa" })).toBeVisible();
  await expect(page.locator("#student-start-overlay")).toBeHidden();
});

test("sample delete is reversible via the undo toast", async ({ page }) => {
  await page.goto("/index.html");
  await page.locator("#title-input").fill("Cobais marines");
  await page.locator("#words-input").fill("balena\ndofi\npeix\ntauro");
  await page.locator(".sample-management summary").click();
  await page.locator("#save-sample-button").click();
  await expect(page.locator("#sample-select")).toContainText("Cobais marines");

  await page.locator("#sample-select").selectOption({ label: "Cobais marines" });
  await expect(page.locator("#delete-sample-button")).toBeEnabled();
  await page.locator("#delete-sample-button").click();

  await expect(page.locator("#sample-undo-toast")).toBeVisible();
  await expect(page.locator("#sample-select option", { hasText: "Cobais marines" })).toHaveCount(0);

  await page.locator("#sample-undo-button").click();
  await expect(page.locator("#sample-undo-toast")).toBeHidden();
  await expect(page.locator("#sample-select")).toContainText("Cobais marines");
});

test("share status warns when the encoded URL approaches messenger limits", async ({ page }) => {
  await page.addInitScript(() => {
    navigator.clipboard = navigator.clipboard || {};
    navigator.clipboard.writeText = () => Promise.resolve();
  });
  // Long word list + form template pushes the encoded URL past the 1400-char threshold.
  const words = Array.from({ length: 30 }, (_, i) => `paraula${String(i).padStart(2, "0")}`).join("\n");
  const formTemplate = "https://docs.google.com/forms/d/" + "x".repeat(900) + "/viewform?entry.10=Nom&entry.20=Cognoms&entry.30=Resultat&entry.40=Tema";
  await generatePuzzle(page, {
    title: "Vocabulari ampli",
    words,
    timer: "0",
    hints: "0",
    formTemplate,
    openStudent: false,
  });

  await page.locator("#teacher-share-button").click();
  await expect(page.locator("#status-message")).toHaveClass(/is-warning/);
  await expect(page.locator("#status-message")).toContainText(/Enllaç molt llarg|long/i);
});

test("send-results blocks with an inline message when the device is offline", async ({ page, context }) => {
  const formTemplate = "https://docs.google.com/forms/d/e/test/viewform?entry.10=Nom&entry.20=Cognoms&entry.30=Resultat&entry.40=Tema";
  await page.addInitScript(() => {
    Math.random = () => 0;
    window.__openedUrls = [];
    window.open = (...args) => { window.__openedUrls.push(args); return null; };
  });

  await generatePuzzle(page, {
    words: "balena\ndofi\npeix",
    timer: "0",
    hints: "0",
    formTemplate,
  });
  await startStudentSession(page);

  const words = core.parseWords("balena\ndofi\npeix").words;
  const puzzle = core.buildPuzzleData(words, "auto", "easy", { title: "Animals del mar" }, { random: () => 0 });
  for (const placement of puzzle.placements) {
    await solvePlacement(page, placement);
  }
  await expect(page.locator("#send-results-button")).toBeVisible();

  await context.setOffline(true);
  await page.locator("#send-results-button").click();
  await expect(page.locator("#result-feedback")).toContainText(/no hi ha internet|no internet|no hay internet/i);
  // The offline check runs before the name prompt: nothing to type, nothing sent.
  await expect(page.locator("#student-name-modal")).toBeHidden();
  await expect.poll(() => page.evaluate(() => window.__openedUrls.length)).toBe(0);

  await context.setOffline(false);
});

test("the phone library starts folded and opens on one category", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/index.html");

  const summary = page.locator(".vocabulary-library summary");
  const createTop = () => page.locator("#generate-button").evaluate(el => el.getBoundingClientRect().top + scrollY);
  await page.locator("#title-input").fill("Mar");
  await page.locator("#words-input").fill("mar\nsol");
  await expect(page.locator("#draft-status")).toBeVisible();
  await expect(page.locator("#lib-search")).toBeHidden();
  const foldedTop = await createTop();
  await summary.focus();
  await page.keyboard.press("Enter");
  await expect(page.locator("#lib-search")).toBeVisible();
  expect(await createTop() - foldedTop).toBeGreaterThan(300);
  await expect(page.locator("#lib-categories .category-chip.is-active")).toHaveText("Animals");
  await expect(page.locator("#lib-results .lib-word-chip")).toHaveCount(17);

  await page.getByRole("button", { name: "Tots", exact: true }).click();
  await expect(page.locator("#lib-results .lib-word-chip").count()).resolves.toBeGreaterThan(17);
  await summary.click();
  await expect(page.locator("#lib-search")).toBeHidden();
  await page.locator("#generate-button").click();
  await expect(page.locator("#teacher-ready-meta")).toContainText("2 paraules");
});

test("desktop library narrows to a search across every category", async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 768 });
  await page.goto("/index.html");

  await expect(page.locator("#lib-results .lib-word-chip")).toHaveCount(17);

  await page.locator("#lib-search").fill("gos");
  await expect(page.locator("#lib-results .lib-word-chip")).toHaveCount(1);
  await expect(page.locator("#lib-results .lib-word-chip")).toHaveText("gos");
});

test("a shared puzzle opens from the canonical cached shell while offline @chromium", async ({ page, context }) => {
  const shared = createSharedPuzzlePath({ title: "Enllaç sense xarxa", timer: 0 });
  await page.goto("/index.html");
  await require("./helpers").waitForOfflineControl(page);

  await context.setOffline(true);
  await page.goto(shared.path);
  await expect(page.locator("#section-student")).toBeVisible();
  await expect(page.locator("#board-title")).toHaveText("Enllaç sense xarxa");
  await expect(page.locator("#student-start-overlay")).toBeVisible();
  await context.setOffline(false);
});

test("defined student words open a definition modal and uncovered custom words stay inert", async ({ page }) => {
  await generatePuzzle(page, {
    title: "Animals barrejats",
    words: "gos\nbalena\ndofi",
    timer: "0",
    hints: "0",
  });
  await startStudentSession(page);

  const dogWord = page.locator("#word-list .word-item").filter({ hasText: "gos" });
  await dogWord.click();

  await expect(page.locator("#word-definition-modal")).toBeVisible();
  await expect(page.locator("#word-definition-title")).toHaveText("gos");
  await expect(page.locator("#word-definition-text")).toContainText("Animal domèstic");
  await expect(page.locator("#word-definition-close")).toBeFocused();

  await page.keyboard.press("Escape");
  await expect(page.locator("#word-definition-modal")).toBeHidden();

  await dogWord.click();
  await page.locator("#word-definition-close").click();
  await expect(page.locator("#word-definition-modal")).toBeHidden();

  await page.locator("#word-list .word-item").filter({ hasText: "balena" }).click();
  await expect(page.locator("#word-definition-modal")).toBeHidden();
});
