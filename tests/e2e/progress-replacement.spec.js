const { test, expect } = require("@playwright/test");
const AxeBuilder = require("@axe-core/playwright").default;
const core = require("../../core.js");
const { generatePuzzle, installPausedClock, solvePlacement, startStudentSession, unlockTeacherView, waitForOfflineControl } = require("./helpers");

const secondKey = core.encodePuzzleConfig({
  version: 3, title: "Paisajes", words: "sol\nmar", difficulty: "easy", size: "8", lang: "es", timer: 0, hints: 1,
  gridRows: ["SOLXXXXX", "MARXXXXX", ...Array(6).fill("XXXXXXXX")],
  placementPaths: ["0.0,0.1,0.2", "1.0,1.1,1.2"],
});
const secondLink = `/es.html#p=${encodeURIComponent(secondKey)}`;

function savedWork(page) {
  return page.evaluate(() => ({
    activity: JSON.parse(localStorage.getItem("word-search-activity-v1")),
    progress: JSON.parse(localStorage.getItem("word-search-progress-v1")),
    draft: JSON.parse(localStorage.getItem("word-search-draft-v1")),
  }));
}

async function playFirstBoard(page) {
  await installPausedClock(page);
  await generatePuzzle(page, { title: "Mascotes", words: "gat\ngos\npeix", size: "8", timer: "300", hints: "3" });
  await startStudentSession(page);
  const { activity } = await savedWork(page);
  const { placements } = core.restorePuzzleSnapshot(core.decodePuzzleConfig(activity.key));
  await solvePlacement(page, placements[0]);
  await expect(page.locator("#progress-text")).toHaveText("1 / 3");
  return placements;
}

async function expectReplacementPrompt(page) {
  await expect(page.locator("#confirm-modal")).toBeVisible();
  await expect(page.locator("#confirm-modal-text")).toContainText(/1\s*\/\s*3/);
  await expect(page.locator("#confirm-modal-cancel")).toBeFocused();
}

test("previewing and reloading another link leaves the original game, time and hint ready to resume", async ({ page }) => {
  const [, target] = await playFirstBoard(page);
  await page.locator("#hint-button").click();
  await page.locator("#hint-word-select").selectOption(target.wordId);
  await page.locator("#hint-start-button").click();
  await page.clock.runFor(10000);
  const original = await savedWork(page);
  await page.goto(secondLink);
  await expect(page.locator("#board-title")).toHaveText("Paisajes");
  await expect(page.locator("#confirm-modal")).toBeHidden();
  await page.reload();
  await expect(page.locator("#board-title")).toHaveText("Paisajes");
  await expect(page.locator("#student-start-overlay")).toBeVisible();
  expect(await savedWork(page)).toEqual(original);

  await page.goto("/index.html");
  await expect(page.locator("#board-title")).toHaveText("Mascotes");
  await expect(page.locator("#student-start-button")).toHaveText("Continuar");
  await expect(page.locator("#student-start-timer")).toHaveText("04:50");
  await expect(page.locator("#student-start-hints")).toHaveText("2");
  await startStudentSession(page);
  await expect(page.locator("#progress-text")).toHaveText("1 / 3");
  await expect(page.locator("#active-hint-text")).toContainText(target.display);
  await page.clock.runFor(1000);
  await expect(page.locator("#timer-display")).toHaveText("04:49");
});

test("only confirming Start on a different link replaces the game in progress", async ({ page }) => {
  await playFirstBoard(page);
  const original = await savedWork(page);
  await page.goto(secondLink);
  const start = page.locator("#student-start-button");
  for (const action of ["Escape", "cancel"]) {
    await start.click();
    await expectReplacementPrompt(page);
    if (action === "Escape") await page.keyboard.press("Escape");
    else await page.locator("#confirm-modal-cancel").click();
    await expect(page.locator("#confirm-modal")).toBeHidden();
    await expect(page.locator("#student-start-overlay")).toBeVisible();
    await expect(page.locator("#board-title")).toHaveText("Paisajes");
    expect(await savedWork(page)).toEqual(original);
  }
  await start.click();
  await expectReplacementPrompt(page);
  await page.locator("#confirm-modal-confirm").click();
  await expect(page.locator("#student-start-overlay")).toBeHidden();
  await expect(page.locator("#progress-text")).toHaveText("0 / 2");
  const { activity, progress, draft } = await savedWork(page);
  expect(activity.key).toBe(secondKey);
  expect(progress).toMatchObject({ key: secondKey, started: true, foundWordIds: [] });
  expect(draft).toEqual(original.draft);
});

test("Enter in an unchanged teacher title cannot silently regenerate a pupil's board", async ({ page }) => {
  await playFirstBoard(page);
  await unlockTeacherView(page);
  const original = await savedWork(page);
  const title = page.locator("#title-input");
  await title.press("Enter");
  await expectReplacementPrompt(page);
  await page.locator("#confirm-modal-cancel").click();
  await expect(page.locator("#confirm-modal")).toBeHidden();
  await expect(title).toHaveValue("Mascotes");
  expect(await savedWork(page)).toEqual(original);

  await title.press("Enter");
  await expectReplacementPrompt(page);
  await page.locator("#confirm-modal-confirm").click();
  await expect(page.locator("#teacher-ready-card")).toBeFocused();
  const { activity, progress } = await savedWork(page);
  expect(activity.key).not.toBe(original.activity.key);
  expect(progress).toMatchObject({ key: activity.key, started: false, foundWordIds: [] });
});

test("loading an example asks once for both the teacher draft and pupil progress", async ({ page }) => {
  await playFirstBoard(page);
  await unlockTeacherView(page);
  await page.locator("#title-input").fill("Borrador");
  await page.locator("#sample-select").selectOption("builtin:0");
  const original = await savedWork(page);
  const example = await page.locator("#sample-select option:checked").textContent();
  await page.locator("#load-sample-button").click();
  await expectReplacementPrompt(page);
  await page.locator("#confirm-modal-cancel").click();
  await expect(page.locator("#title-input")).toHaveValue("Borrador");
  expect(await savedWork(page)).toEqual(original);
  await page.locator("#load-sample-button").click();
  await expectReplacementPrompt(page);
  await page.locator("#confirm-modal-confirm").click();
  await expect(page.locator("#teacher-ready-topic")).toHaveText(example);
  await expect(page.locator("#confirm-modal")).toBeHidden();
  expect((await savedWork(page)).progress).toMatchObject({ started: false, foundWordIds: [] });
});

test("a second tab previewing a link cannot replace progress updated during confirmation", async ({ page, context }) => {
  const [, next] = await playFirstBoard(page);
  const preview = await context.newPage();
  await preview.emulateMedia({ reducedMotion: "reduce" });
  await preview.goto(secondLink);
  await preview.locator("#student-start-button").click();
  await expectReplacementPrompt(preview);
  await expect(page.locator("#workspace-conflict-modal")).toBeHidden();
  await solvePlacement(page, next);
  await expect(page.locator("#progress-text")).toHaveText("2 / 3");
  const latest = await savedWork(page);
  await expect(preview.locator("#workspace-conflict-modal")).toBeVisible();
  await expect(preview.locator("#confirm-modal")).toBeHidden();
  await preview.close();
  expect(await savedWork(page)).toEqual(latest);
});

test("saving a preview as a worksheet keeps the original game until the teacher confirms opening it", async ({ page }) => {
  await playFirstBoard(page);
  const original = await savedWork(page);
  await page.goto(secondLink);
  await unlockTeacherView(page);
  await page.locator("#save-worksheet-button").click();
  await page.locator("#load-sample-button").click();
  await expectReplacementPrompt(page);
  await expect(page.locator("#confirm-modal-text")).toContainText("Mascotes");
  await page.locator("#confirm-modal-cancel").click();
  expect(await savedWork(page)).toEqual(original);
  await page.locator("#load-sample-button").click();
  await page.locator("#confirm-modal-confirm").click();
  await expect(page.locator("#teacher-ready-card")).toBeFocused();
  expect((await savedWork(page)).progress).toMatchObject({ key: secondKey, started: false, foundWordIds: [] });
});

test("reopening the same worksheet keeps progress even if the last save failed", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(secondLink);
  await unlockTeacherView(page);
  await page.locator("#save-worksheet-button").click();
  const sheet = await page.locator("#sample-select").inputValue();
  await page.locator("#teacher-open-student-button").click();
  await startStudentSession(page);
  await page.evaluate(() => {
    const write = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key === "word-search-progress-v1") throw new DOMException("Full", "QuotaExceededError");
      write.call(this, key, value);
    };
  });
  await solvePlacement(page, core.restorePuzzleSnapshot(core.decodePuzzleConfig(secondKey)).placements[0]);
  await expect(page.locator("#progress-text")).toHaveText("1 / 2");
  expect((await savedWork(page)).progress.foundWordIds).toEqual([]);
  await unlockTeacherView(page);
  await page.locator("#sample-select").selectOption(sheet);
  await page.locator("#load-sample-button").click();
  await expect(page.locator("#confirm-modal-text")).not.toContainText("1 / 2");
  await page.locator("#confirm-modal-confirm").click();
  await page.locator("#teacher-open-student-button").click();
  await startStudentSession(page);
  await expect(page.locator("#progress-text")).toHaveText("1 / 2");
});

test("a finished result survives a preview but does not require confirmation to start the next board", async ({ page }) => {
  await playFirstBoard(page);
  await page.locator("#finish-today-button").click();
  await page.locator("#confirm-modal-confirm").click();
  await expect(page.locator("#completion-message")).toBeVisible();
  const result = await savedWork(page);
  await page.goto(secondLink);
  expect(await savedWork(page)).toEqual(result);
  await startStudentSession(page);
  expect((await savedWork(page)).progress).toMatchObject({ key: secondKey, started: true, finishedEarly: false });
});

test("offline legacy links protect the current game and a long title fits the phone dialog @chromium", async ({ page, context }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  const title = "A".repeat(60);
  await generatePuzzle(page, { title, words: "sol\nmar", timer: "0" });
  await waitForOfflineControl(page);
  await startStudentSession(page);
  const original = await savedWork(page);
  await context.setOffline(true);
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto(secondLink.replace("#p=", "?p="));
  await page.locator("#student-start-button").click();
  await expect(page.locator("#confirm-modal-text")).toContainText(title);
  await expect(page.locator("#confirm-modal-cancel")).toBeFocused();
  const dialog = page.locator("#confirm-modal .modal-content");
  expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  expect((await new AxeBuilder({ page }).include("#confirm-modal").analyze()).violations).toEqual([]);
  await page.keyboard.press("Enter");
  await expect(page.locator("#confirm-modal")).toBeHidden();
  await page.goto("/index.html");
  await expect(page.locator("#student-start-button")).toHaveText("Continuar");
  expect((await savedWork(page)).activity.key).toBe(original.activity.key);
});
