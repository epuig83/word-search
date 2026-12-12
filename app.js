(function () {
  "use strict";

  const ALL_CATEGORY_ID = "__all__";
  const FOCUSABLE_SELECTOR = 'button:not([disabled]), [href], input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
  const CORE = globalThis.WORD_SEARCH_CORE;
  if (!CORE) throw new Error("WORD_SEARCH_CORE is required.");
  const APP_HELPERS = globalThis.WORD_SEARCH_APP_HELPERS;
  if (!APP_HELPERS) throw new Error("WORD_SEARCH_APP_HELPERS is required.");
  const APP_STORAGE = globalThis.WORD_SEARCH_APP_STORAGE;
  if (!APP_STORAGE) throw new Error("WORD_SEARCH_APP_STORAGE is required.");
  const APP_MODAL = globalThis.WORD_SEARCH_APP_MODAL;
  if (!APP_MODAL) throw new Error("WORD_SEARCH_APP_MODAL is required.");
  const APP_BOARD = globalThis.WORD_SEARCH_APP_BOARD;
  if (!APP_BOARD) throw new Error("WORD_SEARCH_APP_BOARD is required.");
  const APP_TEACHER = globalThis.WORD_SEARCH_APP_TEACHER;
  if (!APP_TEACHER) throw new Error("WORD_SEARCH_APP_TEACHER is required.");
  const APP_SESSION = globalThis.WORD_SEARCH_APP_SESSION;
  if (!APP_SESSION) throw new Error("WORD_SEARCH_APP_SESSION is required.");

  const APP_DATA = globalThis.WORD_SEARCH_DATA || { vocabulary: {}, samplePuzzles: {}, definitions: {} };
  const TRANSLATIONS = globalThis.WORD_SEARCH_I18N || {};
  const getTranslations = () => TRANSLATIONS[state.lang];
  const VOCABULARY = APP_DATA.vocabulary || {};
  const SAMPLE_PUZZLES = APP_DATA.samplePuzzles || {};
  const WORD_DEFINITIONS = APP_DATA.definitions || {};
  const {
    SAMPLE_LANGS,
    SAMPLE_SIZES,
    spellingVersion,
    parseWords,
    serializeWords,
    wordListText,
    sameCell,
    serializeGridRows,
    serializePlacementCells,
    parsePlacementCells,
    buildPuzzleDataAsync,
    restorePuzzleSnapshot,
    encodePuzzleConfig,
    decodePuzzleConfig,
    parseFormEntries,
    parseResultForm,
    shareableFormTemplate,
    buildFormSubmitUrl,
  } = CORE;
  const {
    formatSecondsAsClock,
    formatTimerSummary,
    formatHintsSummary,
    formatCount,
    buildSelectionPath,
    shareUrlWithFallback,
    readSharedPuzzleParam,
    clearSharedPuzzleParams,
  } = APP_HELPERS;
  const {
    loadTeacherPin: loadTeacherPinFromStorage,
    saveTeacherPin: saveTeacherPinToStorage,
    loadCustomSamples: loadCustomSamplesFromStorage,
    persistCustomSamples: persistCustomSamplesToStorage,
    DEFAULT_TEACHER_PIN,
    loadTheme: loadThemeFromStorage,
    saveTheme: saveThemeToStorage,
    DEFAULT_THEME,
    THEMES,
    loadContrast: loadContrastFromStorage,
    saveContrast: saveContrastToStorage,
    loadLang: loadLangFromStorage,
    saveLang: saveLangToStorage,
    loadProgress: loadProgressFromStorage,
    saveProgress: saveProgressToStorage,
    clearProgress: clearProgressFromStorage,
    loadDraft,
    saveDraft,
    loadActivity,
    saveActivity,
  } = APP_STORAGE;
  const {
    openModal: showModal,
    closeModal: hideModal,
    trapModalFocus,
  } = APP_MODAL.createModalController({ focusableSelector: FOCUSABLE_SELECTOR });
  const workspaceStorage = APP_STORAGE.createWorkspaceStorage({ onConflict: suspendWorkspace });

  // A learning dialog suspends play without changing the pupil's manual pause.
  // Keep the sub-second deadline too: repeatedly opening a dialog must not add time.
  function openModal(overlay, focusTarget, { pauseClock = false } = {}) {
    const learningDialog = overlay === dom.wordDefinitionModal || overlay === dom.hintModal;
    if ((learningDialog || pauseClock) && overlay.hidden) {
      tickTimer();
      state.learningPause = {
        overlay,
        puzzle: state.puzzle,
        running: state.playStartedAt !== null,
      };
      stopTimer();
      clearSelection();
      if (learningDialog) {
        const note = overlay === dom.wordDefinitionModal ? dom.learningDialogNote : dom.hintTimePaused;
        note.hidden = !state.learningPause.running;
      }
      saveStudentProgress();
      if (state.workspaceConflict) return;
    }
    showModal(overlay, focusTarget);
  }

  function closeModal(overlay, options) {
    if (!overlay || overlay.hidden) return;
    const pause = state.learningPause?.overlay === overlay ? state.learningPause : null;
    if (pause) {
      state.learningPause = null;
      // A feedback timeout may have rendered disabled controls behind the dialog.
      // Restore them before the modal controller returns focus to its trigger.
      if (!state.workspaceConflict) render();
    }
    hideModal(overlay, options);
    if (pause?.running && pause.puzzle === state.puzzle && canInteractWithPuzzle() &&
        state.foundWordIds.size < state.puzzle.words.length) {
      startTimer(state.timerSecondsLeft);
    }
  }

  function getVocabularyCategories(lang) {
    return VOCABULARY[lang] || {};
  }

  function getBuiltInSamplePuzzles(lang) {
    return SAMPLE_PUZZLES[lang] || [];
  }

  const librarySpellings = new Map();
  function definitionForWord(word, lang, keepAccents) {
    if (word.definition) return word.definition;
    if (keepAccents) {
      // The dictionary is indexed without accents. Only offer its clue for a
      // spelling the library actually uses, e.g. Catalan “mà” (hand).
      if (!librarySpellings.has(lang)) {
        const words = Object.values(getVocabularyCategories(lang)).flatMap(category => category.words);
        for (const sample of getBuiltInSamplePuzzles(lang)) {
          words.push(...CORE.splitWordEntries(sample.words).map(entry => entry.word));
        }
        librarySpellings.set(lang, new Set(words.map(value => CORE.normalizeWord(value, true))));
      }
      if (!librarySpellings.get(lang).has(CORE.normalizeWord(word.display, true))) return "";
    }
    // The displayed spelling also works on older boards where BRAÇ had the ID BRAC.
    return WORD_DEFINITIONS[lang]?.[CORE.normalizeWord(word.display)] || "";
  }

  function setFormSourceLang(lang) {
    state.formSourceLang = lang;
    dom.vocabularyLang.value = lang || state.lang;
    dom.wordsInput.lang = dom.vocabularyLang.value;
    dom.wordsInput.placeholder = TRANSLATIONS[dom.vocabularyLang.value].field_words_placeholder;
  }

  function readActivityVocabulary() {
    const text = dom.wordsInput.value;
    const sourceLang = dom.vocabularyLang.value;
    const reviewed = state.generatedForm?.words === text && state.puzzle?.sourceLang === sourceLang ? state.puzzle : null;
    // Reparse the teacher's full list with current word IDs, retaining clues by displayed spelling.
    const keepAccents = dom.keepAccents.checked;
    const { words } = parseWords(text, spellingVersion(keepAccents));
    const reviewedClues = new Map(reviewed?.keepAccents === keepAccents
      ? reviewed.words.map(word => [word.display, word.definition]) : []);
    for (const word of words) {
      word.definition ||= reviewedClues.get(word.display) || "";
      if (dom.definitionMode.checked) word.definition = definitionForWord(word, sourceLang, keepAccents);
    }
    return { words, sourceLang };
  }

  function persistCustomSamples() {
    if (!checkWorkspace()) return false;
    if (persistCustomSamplesToStorage(state.customSamples, workspaceStorage)) {
      return true;
    }
    setStatus(TRANSLATIONS[state.lang].msg_storage_unavailable, "error");
    return false;
  }

  function getCustomSamplePuzzles(lang) {
    return state.customSamples[lang] || [];
  }

  // Play time counts while the board is in play, with or without a countdown:
  // startTimer opens a stretch and stopTimer (pause, teacher tab, finish) closes it.
  function elapsedPlayTime(now = Date.now()) {
    // A suspended tab can receive its final tick minutes after the deadline.
    const end = Math.min(now, state.timerDeadline ?? now);
    const runningMs = state.playStartedAt === null ? 0 : Math.max(0, end - state.playStartedAt);
    const elapsedMs = Math.round(state.elapsedSeconds * 1000) + runningMs;
    return Math.min(state.puzzle?.timerDuration || Infinity, elapsedMs / 1000);
  }

  function playElapsedSeconds() {
    return Math.floor(elapsedPlayTime());
  }

  function stopTimer() {
    const now = Date.now();
    state.elapsedSeconds = elapsedPlayTime(now);
    state.playStartedAt = null;
    if (state.timerTimeoutId !== null) {
      clearTimeout(state.timerTimeoutId);
      state.timerTimeoutId = null;
    }
    if (state.timerDeadline !== null) {
      state.timerRemainingMs = Math.max(0, state.timerDeadline - now);
      state.timerSecondsLeft = Math.ceil(state.timerRemainingMs / 1000);
    }
    state.timerDeadline = null;
  }

  function prefersReducedMotion() {
    return Boolean(globalThis.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches);
  }

  function shouldShowStudentStartOverlay() {
    return Boolean(state.puzzle && state.activeTab === "student" && !state.studentSessionStarted && (state.resumeAvailable || !state.timerExpired));
  }

  function isStudentSessionActive() {
    return Boolean(!state.workspaceConflict && state.puzzle && state.activeTab === "student" && state.mode === "student" &&
      state.studentSessionStarted && !state.timerExpired && !state.finishedEarly && !state.timerPaused);
  }

  function canInteractWithPuzzle() {
    return isStudentSessionActive() && !state.learningPause;
  }

  function pauseTimer() {
    if (!canInteractWithPuzzle() || state.puzzle.timerDuration <= 0) return;
    tickTimer();
    if (state.timerExpired || state.workspaceConflict) return;
    stopTimer();
    state.timerPaused = true;
    state.dragSelection = null;
    state.clickAnchor = null;
    state.previewCells = [];
    render();
    saveStudentProgress();
  }

  function resumeTimer() {
    if (!state.timerPaused || state.mode !== "student") return;
    state.timerPaused = false;
    if (!state.timerExpired) {
      startTimer(state.timerSecondsLeft);
    }
    render();
  }

  function syncStudentStartOverlay() {
    const t = TRANSLATIONS[state.lang];
    const resuming = state.resumeAvailable;
    dom.studentStartTitle.textContent = resuming ? t.student_resume_title : t.student_start_title;
    dom.studentStartText.textContent = resuming
      ? t.student_resume_text.replace("{found}", state.foundWordIds.size).replace("{total}", state.puzzle.words.length)
      : state.puzzle?.definitionMode ? t.definition_instructions : t.student_start_text;
    dom.studentStartButton.textContent = resuming ? t.btn_continue : t.btn_start_game;
    if (resuming && state.finishedEarly) {
      dom.studentStartTitle.textContent = t.finish_done;
      dom.studentStartText.textContent = t.completion_score.replace("{found}", state.foundWordIds.size).replace("{total}", state.puzzle.words.length);
      dom.studentStartButton.textContent = t.btn_view_result;
    }
    dom.newStudentButton.hidden = !resuming;
    dom.selectionDemo.hidden = resuming || Boolean(state.puzzle?.definitionMode);
    if (dom.studentStartTimer) {
      dom.studentStartTimer.textContent = state.puzzle
        ? (resuming && state.puzzle.timerDuration > 0 ? formatSecondsAsClock(state.timerSecondsLeft) : formatTimerSummary(state.puzzle.timerDuration, t))
        : TRANSLATIONS[state.lang].timer_none;
    }
    if (dom.studentStartHints) {
      dom.studentStartHints.textContent = state.puzzle
        ? formatHintsSummary(resuming ? state.hintsRemaining : state.puzzle.hintsAllowed, t)
        : TRANSLATIONS[state.lang].hints_none;
    }
    const shouldShow = shouldShowStudentStartOverlay();
    if (dom.studentStartOverlay) dom.studentStartOverlay.hidden = !shouldShow;
    if (dom.studentPlaySurface) {
      dom.studentPlaySurface.classList.toggle("is-blocked", shouldShow);
      if ("inert" in dom.studentPlaySurface) dom.studentPlaySurface.inert = shouldShow;
    }
  }

  function focusStudentStartButton() {
    requestAnimationFrame(() => dom.studentStartButton?.focus());
  }

  function ensureCompletionMessageVisible() {
    const message = dom.completionMessage;
    const viewportHeight = window.innerHeight || document.documentElement.clientHeight || 0;
    if (!viewportHeight) return;
    const gutter = Math.min(72, Math.max(24, viewportHeight * 0.12));
    // Prefer the message itself when visible (mobile layout renders it below the grid);
    // fall back to the grid only when the message has no layout (hidden).
    const messageRect = message?.getBoundingClientRect();
    const useMessage = message instanceof HTMLElement && !message.hidden && messageRect && messageRect.height > 0;
    const target = useMessage ? message : (dom.gridContainer || message);
    if (!(target instanceof HTMLElement)) return;
    const rect = target.getBoundingClientRect();
    if (rect.top >= gutter && rect.bottom <= viewportHeight - gutter) return;
    target.scrollIntoView({
      block: useMessage ? "nearest" : "center",
      behavior: prefersReducedMotion() ? "auto" : "smooth",
    });
  }

  function revealCompletionMessage() {
    requestAnimationFrame(() => {
      if (dom.completionMessage.hidden || state.activeTab !== "student") return;
      ensureCompletionMessageVisible();
      if (!document.body.classList.contains("has-modal")) sessionController.focusResult({ preventScroll: true });
    });
  }

  function finishPartialSession(reason) {
    if (state.workspaceConflict || !state.puzzle || state.finishedEarly || state.timerExpired ||
        state.foundWordIds.size === state.puzzle.words.length || (reason === "expired" && state.timerPaused)) return;
    stopTimer();
    state.timerExpired = reason === "expired";
    state.finishedEarly = reason === "pupil";
    if (state.timerExpired) state.timerSecondsLeft = 0;
    if (state.finishedEarly) {
      state.hintCell = null;
      state.hintDirectionCell = null;
    }
    state.timerPaused = false;
    state.boardDefinitionWordId = null;
    state.dragSelection = null;
    state.clickAnchor = null;
    state.previewCells = [];
    closeModal(dom.hintModal, { restoreFocus: false });
    render();
    saveStudentProgress();
    revealCompletionMessage();
    if (state.timerExpired) announce(getTranslations().completion_msg_expired);
  }

  async function finishForToday() {
    if (!checkWorkspace() || state.mode !== "student" || !state.studentSessionStarted) return;
    tickTimer();
    const puzzle = state.puzzle;
    if (!puzzle || state.timerExpired || state.finishedEarly || state.foundWordIds.size === puzzle.words.length) return;
    const t = getTranslations();
    // Safari can leave focus on a grid cell when the pupil taps the finish button.
    dom.finishTodayButton.focus({ preventScroll: true });
    const confirmed = await confirmDialog({
      title: t.finish_today,
      message: t.finish_confirm.replace("{found}", state.foundWordIds.size).replace("{total}", puzzle.words.length),
      confirmLabel: t.finish_today,
      cancelLabel: t.keep_playing,
      pauseClock: true,
    });
    if (confirmed && puzzle === state.puzzle && checkWorkspace()) finishPartialSession("pupil");
  }

  function updateTimerDisplay() {
    if (!dom.timerDisplay) return;
    const t = state.timerSecondsLeft;
    if (t <= 0) {
      dom.timerDisplay.textContent = TRANSLATIONS[state.lang].timer_expired;
      dom.timerDisplay.classList.remove("is-warning");
      dom.timerDisplay.classList.add("is-expired");
      return;
    }
    dom.timerDisplay.textContent = formatSecondsAsClock(t);
    dom.timerDisplay.classList.toggle("is-warning", t <= 60);
    dom.timerDisplay.classList.remove("is-expired");
  }

  function startTimer(totalSeconds) {
    stopTimer();
    state.playStartedAt = Date.now();
    if (!(state.puzzle?.timerDuration > 0)) return;
    const remainingMs = state.timerRemainingMs ?? Math.max(0, totalSeconds * 1000);
    state.timerSecondsLeft = Math.ceil(remainingMs / 1000);
    if (state.timerSecondsLeft <= 0) {
      finishPartialSession("expired");
      return;
    }
    // Wall-clock deadline so a backgrounded tab (whose 1s ticks get throttled or
    // dropped) doesn't gift extra time — each tick recomputes the remaining
    // seconds from the clock instead of blindly decrementing by one.
    state.timerDeadline = state.playStartedAt + remainingMs;
    dom.timerDisplay.hidden = false;
    dom.timerDisplay.classList.remove("is-warning", "is-expired");
    updateTimerDisplay();
    scheduleTimerTick();
  }

  function scheduleTimerTick() {
    // A resumed countdown may cross its next display boundary in under a second.
    const remainingMs = Math.max(0, state.timerDeadline - Date.now());
    state.timerTimeoutId = setTimeout(() => {
      tickTimer();
      if (state.timerDeadline !== null) scheduleTimerTick();
    }, remainingMs > 0 ? remainingMs % 1000 || 1000 : 0);
  }

  function tickTimer() {
    if (state.timerDeadline === null) return;
    const prev = state.timerSecondsLeft;
    state.timerSecondsLeft = Math.max(0, Math.ceil((state.timerDeadline - Date.now()) / 1000));
    if (state.timerSecondsLeft === prev) return;
    updateTimerDisplay();
    // Boundary-crossing checks (not equality) so a multi-second jump after the
    // tab wakes still fires the one-minute warning and a save exactly once.
    if (prev > 60 && state.timerSecondsLeft <= 60) announce(TRANSLATIONS[state.lang].timer_warning_minute);
    if (state.timerSecondsLeft % 5 === 0 || state.timerSecondsLeft <= 0) saveStudentProgress();
    if (state.timerSecondsLeft <= 0) finishPartialSession("expired");
  }

  function clampFocusedCell(cell) {
    if (!state.puzzle) return null;
    const maxIndex = state.puzzle.actualSize - 1;
    return {
      row: Math.max(0, Math.min(maxIndex, cell?.row ?? 0)),
      col: Math.max(0, Math.min(maxIndex, cell?.col ?? 0)),
    };
  }

  function setFocusedCell(cell) {
    state.focusedCell = clampFocusedCell(cell);
    if (state.clickAnchor && state.focusedCell) {
      state.previewCells = buildSelectionPath(state.clickAnchor, state.focusedCell);
    }
    return state.focusedCell;
  }

  function getGridCellFromElement(element) {
    const btn = element?.closest?.(".grid-cell");
    if (!btn) return null;
    return { row: Number(btn.dataset.row), col: Number(btn.dataset.col) };
  }

  function focusGridCell(cell, { reveal = false } = {}) {
    if (!cell) return;
    const btn = dom.puzzleGrid.querySelector(`[data-row="${cell.row}"][data-col="${cell.col}"]`);
    if (!btn) return;
    if (btn.tabIndex !== 0) {
      const previous = dom.puzzleGrid.querySelector('[tabindex="0"]');
      if (previous) previous.tabIndex = -1;
      btn.tabIndex = 0;
    }
    btn.focus({ preventScroll: true });
    if (reveal) {
      if (!dom.gridDefinition.hidden) {
        dom.puzzleGrid.style.setProperty("--definition-height", `${dom.gridDefinition.offsetHeight}px`);
      }
      btn.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" });
    }
  }

  function clearSelection() {
    state.clickAnchor = null;
    state.previewCells = [];
  }

  function selectCell(cell) {
    if (!canInteractWithPuzzle()) return;
    setFocusedCell(cell);
    if (!state.clickAnchor) {
      state.clickAnchor = cell;
      state.previewCells = [cell];
      return;
    }
    if (sameCell(cell, state.clickAnchor)) {
      clearSelection();
      return;
    }
    checkMatch(buildSelectionPath(state.clickAnchor, cell));
    clearSelection();
  }

  function completeSelection(start, end, moved) {
    if (!moved) {
      selectCell(start);
      return;
    }
    setFocusedCell(end);
    checkMatch(buildSelectionPath(start, end));
    clearSelection();
  }

  function moveFocusedCell(rowDelta, colDelta) {
    const current = clampFocusedCell(state.focusedCell);
    if (!current) return null;
    return setFocusedCell({ row: current.row + rowDelta, col: current.col + colDelta });
  }

  function getDefaultBoardInputMode() {
    return globalThis.matchMedia?.("(pointer: coarse)")?.matches ? "touch" : "pointer";
  }

  function debounce(fn, ms) {
    let id;
    return (...args) => { clearTimeout(id); id = setTimeout(() => fn(...args), ms); };
  }

  const state = {
    lang: "ca",
    puzzle: null,
    foundWordIds: new Set(),
    foundWordPaths: new Map(),
    foundPlacementIds: new Set(),
    prevFoundPlacementIds: new Set(),
    foundWordColors: new Map(),
    clickAnchor: null,
    previewCells: [],
    dragSelection: null,
    mode: "student",
    activeTab: "teacher",
    celebrated: false,
    activeCategory: null,
    pinCallback: null,
    nameCallback: null,
    boardFlash: null,
    wrongCells: [],
    hintCell: null,
    completionDismissed: false,
    progressSaveWarned: false,
    restoring: true,
    generating: false,
    workspaceConflict: false,
    keepDraftFromLink: false,
    previousGame: null,
    draftNeedsSave: false,
    deferredTeacherDraft: null,
    generatedForm: null,
    formSourceLang: null,
    resumeAvailable: false,
    hintStages: {},
    hintDirectionCell: null,
    selectedHintWordId: null,
    customSamples: loadCustomSamplesFromStorage(),
    teacherPin: loadTeacherPinFromStorage(),
    theme: loadThemeFromStorage(),
    timerTimeoutId: null,
    timerSecondsLeft: 0,
    timerDeadline: null,
    timerRemainingMs: null,
    elapsedSeconds: 0,
    playStartedAt: null,
    timerExpired: false,
    finishedEarly: false,
    timerPaused: false,
    studentSessionStarted: false,
    hintsRemaining: 0,
    studentName: { nom: "", cognoms: "" },
    formTemplate: "",
    activeDefinitionWordId: null,
    boardDefinitionWordId: null,
    learningPause: null,
    reviewWordIds: [],
    reviewIndex: 0,
    focusedCell: null,
    lastBoardInputMode: getDefaultBoardInputMode(),
  };

  function getPuzzleSourceLang() {
    return state.puzzle?.sourceLang || state.lang;
  }

  function composePuzzle(puzzle) {
    return {
      ...puzzle,
      difficultyLabel: TRANSLATIONS[state.lang][`diff_${puzzle.difficulty}`],
    };
  }

  function buildInitialPuzzleProgress(puzzle = state.puzzle) {
    return {
      mode: "student",
      foundWordIds: new Set(),
      foundWordPaths: new Map(),
      foundPlacementIds: new Set(),
      prevFoundPlacementIds: new Set(),
      foundWordColors: new Map(),
      hintsRemaining: puzzle?.hintsAllowed || 0,
      clickAnchor: null,
      previewCells: [],
      dragSelection: null,
      celebrated: false,
      timerExpired: false,
      finishedEarly: false,
      timerPaused: false,
      studentSessionStarted: false,
      resumeAvailable: false,
      studentName: { nom: "", cognoms: "" },
      hintStages: {},
      selectedHintWordId: null,
      hintDirectionCell: null,
      activeDefinitionWordId: null,
      boardDefinitionWordId: null,
      learningPause: null,
      reviewWordIds: [],
      reviewIndex: 0,
      timerSecondsLeft: puzzle?.timerDuration || 0,
      timerRemainingMs: null,
      elapsedSeconds: 0,
      playStartedAt: null,
      focusedCell: null,
      boardFlash: null,
      wrongCells: [],
      hintCell: null,
      completionDismissed: false,
      resultFeedback: null,
      resultFormUrl: null,
    };
  }

  function resetPuzzleProgress() {
    if (!state.restoring && !checkWorkspace()) return;
    stopTimer();
    resetFeedback?.();
    state.previousGame = null;
    Object.assign(state, buildInitialPuzzleProgress());
    dom.gridCells = null;
    dom.wordListItems = null;
    if (!state.restoring) clearProgressFromStorage(workspaceStorage);
    if (dom.studentNomInput) dom.studentNomInput.value = "";
    if (dom.studentCognomsInput) dom.studentCognomsInput.value = "";
    closeWordDefinitionModal({ restoreFocus: false });
    closeModal(dom.hintModal, { restoreFocus: false });
  }

  function buildShareConfigFromPuzzle(puzzle, formTemplate = state.formTemplate) {
    return {
      version: puzzle.shareVersion ?? spellingVersion(puzzle.keepAccents),
      title: puzzle.title,
      words: serializeWords(puzzle.words),
      difficulty: puzzle.difficulty,
      size: puzzle.requestedSize || "auto",
      lang: puzzle.sourceLang || state.lang,
      timer: puzzle.timerDuration,
      hints: puzzle.hintsAllowed,
      definitionMode: puzzle.definitionMode,
      formTemplate: shareableFormTemplate(formTemplate),
      gridRows: serializeGridRows(puzzle.grid),
      placementPaths: puzzle.placements.map(placement => serializePlacementCells(placement.cells)),
    };
  }

  // Stable identity for a puzzle's saved progress: derived from its defining
  // config plus snapshot, so progress only resumes for the same shared board.
  function puzzleProgressKey(puzzle) {
    return encodePuzzleConfig(buildShareConfigFromPuzzle(puzzle));
  }

  function matchesSavedPuzzle(savedKey, puzzle) {
    return matchesPuzzleKey(savedKey, puzzleProgressKey(puzzle));
  }

  function matchesPuzzleKey(savedKey, key) {
    if (savedKey === key) return true;
    // Older progress keys embedded the teacher's original prefilled URL.
    const legacy = decodePuzzleConfig(savedKey);
    if (!legacy?.formTemplate) return false;
    legacy.formTemplate = shareableFormTemplate(legacy.formTemplate);
    return JSON.stringify(legacy) === JSON.stringify(decodePuzzleConfig(key));
  }

  function currentProgressRecord() {
    const remainingMs = state.timerDeadline === null ? state.timerRemainingMs : Math.max(0, state.timerDeadline - Date.now());
    return {
      key: puzzleProgressKey(state.puzzle),
      foundWordIds: [...state.foundWordIds],
      foundWordPaths: Object.fromEntries([...state.foundWordPaths].map(([id, cells]) => [id, serializePlacementCells(cells)])),
      timerSecondsLeft: remainingMs === null ? state.timerSecondsLeft : Math.ceil(remainingMs / 1000),
      timerRemainingMs: remainingMs,
      elapsedSeconds: elapsedPlayTime(),
      timerExpired: state.timerExpired,
      finishedEarly: state.finishedEarly,
      hintsRemaining: state.hintsRemaining,
      started: state.studentSessionStarted || state.resumeAvailable,
      hintStages: state.hintStages,
      selectedHintWordId: state.selectedHintWordId,
      boardDefinitionWordId: state.boardDefinitionWordId,
      visibleHintLevel: state.hintDirectionCell ? 2 : state.hintCell ? 1 : 0,
    };
  }

  function saveStudentProgress() {
    if (!state.puzzle || state.restoring || state.previousGame || !checkWorkspace()) return;
    saveWorkspace();
    const saved = saveProgressToStorage(currentProgressRecord(), workspaceStorage);
    // Private mode and a full quota both fail here, and this runs every 5 timer
    // seconds — so warn once instead of silently losing a 20-minute session on reload.
    if (!saved && !state.progressSaveWarned) {
      state.progressSaveWarned = true;
      setStatus(TRANSLATIONS[state.lang].msg_storage_unavailable, "error");
      announce(TRANSLATIONS[state.lang].msg_storage_unavailable);
    }
  }

  // Restores the pupil's actual selections after validating their geometry and letters
  // against this board; an invalid stored path falls back to the original placement.
  function applyResumeProgress(record, progress) {
    const { puzzle } = progress;
    if (!puzzle || !record || !Array.isArray(record.foundWordIds)) return;
    record.foundWordIds.forEach(wordId => {
      const placement = puzzle.placements.find(item => item.wordId === wordId);
      if (!placement || progress.foundWordIds.has(wordId)) return;
      progress.foundPlacementIds.add(placement.placementId);
      progress.foundWordIds.add(wordId);
      progress.foundWordColors.set(wordId, `wc-${progress.foundWordColors.size % 5}`);
      const cells = parsePlacementCells(record.foundWordPaths?.[wordId], wordId.length, puzzle.actualSize);
      const letters = cells?.map(cell => puzzle.grid[cell.row][cell.col]).join("");
      const valid = letters === wordId || (letters && [...letters].reverse().join("") === wordId);
      progress.foundWordPaths.set(wordId, valid ? cells : placement.cells);
    });
    if (Number.isFinite(record.timerSecondsLeft) && puzzle.timerDuration > 0) {
      progress.timerSecondsLeft = Math.max(0, Math.min(puzzle.timerDuration, record.timerSecondsLeft));
    }
    if (Number.isFinite(record.timerRemainingMs) && puzzle.timerDuration > 0) {
      progress.timerRemainingMs = Math.max(0, Math.min(puzzle.timerDuration * 1000, record.timerRemainingMs));
      progress.timerSecondsLeft = Math.ceil(progress.timerRemainingMs / 1000);
    }
    if (Number.isFinite(record.elapsedSeconds)) progress.elapsedSeconds = Math.max(0, record.elapsedSeconds);
    if (Number.isFinite(record.hintsRemaining) && puzzle.hintsAllowed !== -1) {
      progress.hintsRemaining = Math.max(0, Math.min(puzzle.hintsAllowed, record.hintsRemaining));
    }
    progress.timerExpired = Boolean(record.timerExpired) && progress.foundWordIds.size < puzzle.words.length;
    progress.finishedEarly = record.finishedEarly === true && !progress.timerExpired && progress.foundWordIds.size < puzzle.words.length;
    puzzle.words.forEach(word => {
      const stage = record.hintStages?.[word.id];
      if (stage === 1 || stage === 2) progress.hintStages[word.id] = stage;
    });
    const selected = puzzle.placements.find(item => item.wordId === record.selectedHintWordId);
    if (selected && puzzle.hintsAllowed !== 0 && progress.hintStages[selected.wordId] && !progress.foundWordIds.has(selected.wordId)) {
      progress.selectedHintWordId = selected.wordId;
      if (record.visibleHintLevel === 1 || record.visibleHintLevel === 2) {
        progress.hintCell = selected.cells[0];
        if (record.visibleHintLevel === 2 && progress.hintStages[selected.wordId] === 2) progress.hintDirectionCell = selected.cells[1];
      }
    }
    if (puzzle.definitionMode && !progress.timerExpired && !progress.finishedEarly && !progress.hintCell &&
        puzzle.words.some(word => word.id === record.boardDefinitionWordId && !progress.foundWordIds.has(word.id))) {
      progress.boardDefinitionWordId = record.boardDefinitionWordId;
    }
    progress.resumeAvailable = Boolean(record.started || progress.foundWordIds.size || progress.timerExpired || progress.finishedEarly ||
      progress.timerSecondsLeft !== puzzle.timerDuration || progress.hintsRemaining !== puzzle.hintsAllowed ||
      Object.keys(progress.hintStages).length);
    if (progress.foundWordIds.size === puzzle.words.length) progress.celebrated = true;
  }

  function gameSummary(progress) {
    if (!progress.puzzle || !(progress.studentSessionStarted || progress.resumeAvailable)) return null;
    const found = progress.foundWordIds.size;
    const total = progress.puzzle.words.length;
    return {
      title: progress.puzzle.title,
      found,
      total,
      finished: progress.timerExpired || progress.finishedEarly || found === total,
    };
  }

  // A different shared link is only a preview until the pupil starts it. Validate
  // the old record just as we would on resume, without applying it to the new grid.
  function previousGameSummary(record) {
    let puzzle;
    try { puzzle = restorePuzzleSnapshot(decodePuzzleConfig(record.key)); }
    catch { return null; }
    const progress = { puzzle, ...buildInitialPuzzleProgress(puzzle) };
    applyResumeProgress(record, progress);
    const summary = gameSummary(progress);
    return summary && { ...summary, key: record.key };
  }

  const dom = {
    teacherPreview: document.querySelector("#teacher-preview"),
    teacherPreviewGrid: document.querySelector("#teacher-preview-grid"),
    teacherPreviewWords: document.querySelector("#teacher-preview-words"),
    teacherPreviewSolution: document.querySelector("#teacher-preview-solution"),
    activeHint: document.querySelector("#active-hint"),
    activeHintClue: document.querySelector("#active-hint-clue"),
    activeHintInstruction: document.querySelector("#active-hint-instruction"),
    activeHintCost: document.querySelector("#active-hint-cost"),
    activeHintDirection: document.querySelector("#active-hint-direction"),
    activeHintHide: document.querySelector("#active-hint-hide"),
    hintTimePaused: document.querySelector("#hint-time-paused"),
    learningDialogNote: document.querySelector("#learning-dialog-note"),
    reviewWordsButton: document.querySelector("#review-words-button"),
    completionReviewNote: document.querySelector("#completion-review-note"),
    completionMissing: document.querySelector("#completion-missing"),
    completionMissingWords: document.querySelector("#completion-missing-words"),
    finishTodayButton: document.querySelector("#finish-today-button"),
    wordReviewNext: document.querySelector("#word-review-next"),
    wordReviewProgress: document.querySelector("#word-review-progress"),
    wordReviewLocation: document.querySelector("#word-review-location"),
    wordReviewGrid: document.querySelector("#word-review-grid"),
    wordReviewPath: document.querySelector("#word-review-path"),
    metaDescription: document.querySelector('meta[name="description"]'),
    canonicalLink: document.querySelector('link[rel="canonical"]'),
    ogTitle: document.querySelector('meta[property="og:title"]'),
    ogDescription: document.querySelector('meta[property="og:description"]'),
    ogSiteName: document.querySelector('meta[property="og:site_name"]'),
    ogLocale: document.querySelector('meta[property="og:locale"]'),
    ogUrl: document.querySelector('meta[property="og:url"]'),
    twitterTitle: document.querySelector('meta[name="twitter:title"]'),
    twitterDescription: document.querySelector('meta[name="twitter:description"]'),
    structuredData: document.querySelector("#structured-data"),
    form: document.querySelector("#generator-form"),
    generateButton: document.querySelector("#generate-button"),
    draftStatus: document.querySelector("#draft-status"),
    teacherPendingChanges: document.querySelector("#teacher-pending-changes"),
    teacherReadyNote: document.querySelector("#teacher-ready-note"),
    accentSetup: document.querySelector("#accent-setup"),
    saveWorksheetButton: document.querySelector("#save-worksheet-button"),
    titleInput: document.querySelector("#title-input"),
    vocabularyLang: document.querySelector("#vocabulary-lang"),
    titleError: document.querySelector("#title-error"),
    wordsInput: document.querySelector("#words-input"),
    definitionMode: document.querySelector("#definition-mode"),
    keepAccents: document.querySelector("#keep-accents"),
    definitionModeHelp: document.querySelector("#definition-mode-help"),
    clearWordsButton: document.querySelector("#clear-words-button"),
    wordsCount: document.querySelector("#words-count"),
    wordsFeedback: document.querySelector("#words-feedback"),
    difficultyInput: document.querySelector("#difficulty-input"),
    sizeInput: document.querySelector("#size-input"),
    presetBtns: document.querySelectorAll(".preset-btn"),
    advancedSettingsSummary: document.querySelector("#advanced-settings-summary"),
    sampleSelect: document.querySelector("#sample-select"),
    loadSampleButton: document.querySelector("#load-sample-button"),
    saveSampleButton: document.querySelector("#save-sample-button"),
    deleteSampleButton: document.querySelector("#delete-sample-button"),
    exportSamplesButton: document.querySelector("#export-samples-button"),
    importSamplesButton: document.querySelector("#import-samples-button"),
    importSamplesInput: document.querySelector("#import-samples-input"),
    sampleUndoToast: document.querySelector("#sample-undo-toast"),
    sampleStatus: document.querySelector("#sample-status"),
    sampleUndoButton: document.querySelector("#sample-undo-button"),
    solutionToggleButton: document.querySelector("#solution-toggle-button"),
    resetProgressButton: document.querySelector("#reset-progress-button"),
    pauseButton: document.querySelector("#pause-button"),
    printButton: document.querySelector("#print-button"),
    printSolutionButton: document.querySelector("#print-solution-button"),
    teacherTools: document.querySelector("#teacher-tools"),
    statusMessage: document.querySelector("#status-message"),
    teacherReadyCard: document.querySelector("#teacher-ready-card"),
    teacherReadyTopic: document.querySelector("#teacher-ready-topic"),
    teacherReadyMeta: document.querySelector("#teacher-ready-meta"),
    teacherOpenStudentButton: document.querySelector("#teacher-open-student-button"),
    teacherShareButton: document.querySelector("#teacher-share-button"),
    teacherPrintButton: document.querySelector("#teacher-print-button"),
    teacherPrintSolutionButton: document.querySelector("#teacher-print-solution-button"),
    teacherVariantsButton: document.querySelector("#teacher-variants-button"),
    boardTitle: document.querySelector("#board-title"),
    boardInstructions: document.querySelector("#board-instructions"),
    printInstructions: document.querySelector("#print-instructions"),
    boardStatus: document.querySelector("#board-status"),
    progressText: document.querySelector("#progress-text"),
    progressBar: document.querySelector("#progress-bar"),
    puzzleGrid: document.querySelector("#puzzle-grid"),
    wordList: document.querySelector("#word-list"),
    wordBankLabel: document.querySelector("#word-bank-label"),
    wordBankCount: document.querySelector("#word-bank-count"),
    wordDefinitionsHelp: document.querySelector("#word-definitions-help"),
    studentActions: document.querySelector("#student-actions"),
    studentGamebar: document.querySelector("#student-gamebar"),
    studentPlaySurface: document.querySelector("#student-play-surface"),
    studentStartOverlay: document.querySelector("#student-start-overlay"),
    studentStartTimer: document.querySelector("#student-start-timer"),
    studentStartHints: document.querySelector("#student-start-hints"),
    studentStartButton: document.querySelector("#student-start-button"),
    studentStartTitle: document.querySelector("#student-start-title"),
    studentStartText: document.querySelector("#student-start-text"),
    newStudentButton: document.querySelector("#new-student-button"),
    selectionDemo: document.querySelector("#selection-demo"),
    gridContainer: document.querySelector("#grid-container"),
    gridDefinition: document.querySelector("#grid-definition"),
    completionMessage: document.querySelector("#completion-message"),
    completionMessageTitle: document.querySelector("#completion-message-title"),
    completionNote: document.querySelector("#completion-note"),
    completionTime: document.querySelector("#completion-time"),
    celebrationCanvas: document.querySelector("#celebration-canvas"),
    playAgainButton: document.querySelector("#play-again-button"),
    viewBoardButton: document.querySelector("#view-board-button"),
    viewResultButton: document.querySelector("#view-result-button"),
    langBtns: document.querySelectorAll(".lang-btn"),
    themeBtns: document.querySelectorAll(".theme-btn"),
    contrastToggle: document.querySelector("#contrast-toggle"),
    fullscreenToggle: document.querySelector("#fullscreen-toggle"),
    libSearch: document.querySelector("#lib-search"),
    libCategories: document.querySelector("#lib-categories"),
    libResults: document.querySelector("#lib-results"),
    tabTeacher: document.querySelector("#tab-teacher"),
    tabStudent: document.querySelector("#tab-student"),
    studentTabHelp: document.querySelector("#student-tab-help"),
    sectionTeacher: document.querySelector("#section-teacher"),
    sectionStudent: document.querySelector("#section-student"),
    timerInput: document.querySelector("#timer-input"),
    hintsInput: document.querySelector("#hints-input"),
    timerDisplay: document.querySelector("#timer-display"),
    hintButton: document.querySelector("#hint-button"),
    hintModal: document.querySelector("#hint-modal"),
    hintWordSelect: document.querySelector("#hint-word-select"),
    hintWordLabel: document.querySelector('label[for="hint-word-select"]'),
    hintExplanation: document.querySelector("#hint-explanation"),
    hintStartButton: document.querySelector("#hint-start-button"),
    hintDirectionButton: document.querySelector("#hint-direction-button"),
    hintCloseButton: document.querySelector("#hint-close-button"),
    currentPinInput: document.querySelector("#current-pin-input"),
    newPinInput: document.querySelector("#new-pin-input"),
    confirmPinInput: document.querySelector("#confirm-pin-input"),
    pinChangeForm: document.querySelector("#pin-change-form"),
    savePinButton: document.querySelector("#save-pin-button"),
    pinChangeMessage: document.querySelector("#pin-change-message"),
    pinChangeDetails: document.querySelector("#pin-change-details"),
    defaultPinWarning: document.querySelector("#default-pin-warning"),
    srAnnounce: document.querySelector("#sr-announce"),
    shareButton: document.querySelector("#share-button"),
    formTemplateInput: document.querySelector("#form-template-input"),
    formUrlMapping: document.querySelector("#form-url-mapping"),
    sendResultsButton: document.querySelector("#send-results-button"),
    resultFeedback: document.querySelector("#result-feedback"),
    resultFormLink: document.querySelector("#result-form-link"),
    studentNameModal: document.querySelector("#student-name-modal"),
    studentNameForm: document.querySelector("#student-name-form"),
    studentNameCancel: document.querySelector("#student-name-cancel"),
    studentNomInput: document.querySelector("#student-nom-input"),
    studentCognomsInput: document.querySelector("#student-cognoms-input"),
    wordDefinitionModal: document.querySelector("#word-definition-modal"),
    wordDefinitionTitle: document.querySelector("#word-definition-title"),
    wordDefinitionKicker: document.querySelector("#word-definition-kicker"),
    wordDefinitionText: document.querySelector("#word-definition-text"),
    wordDefinitionFound: document.querySelector("#word-definition-found"),
    wordDefinitionClose: document.querySelector("#word-definition-close"),
    wordDefinitionListen: document.querySelector("#word-definition-listen"),
    wordDefinitionHint: document.querySelector("#word-definition-hint"),
    wordDefinitionSearch: document.querySelector("#word-definition-search"),
    wordDefinitionHintNote: document.querySelector("#word-definition-hint-note"),
    confirmModal: document.querySelector("#confirm-modal"),
    confirmModalTitle: document.querySelector("#confirm-modal-title"),
    confirmModalText: document.querySelector("#confirm-modal-text"),
    confirmModalConfirm: document.querySelector("#confirm-modal-confirm"),
    confirmModalCancel: document.querySelector("#confirm-modal-cancel"),
    pinModal: document.querySelector("#pin-modal"),
    pinForm: document.querySelector("#pin-form"),
    pinInput: document.querySelector("#pin-input"),
    pinError: document.querySelector("#pin-error"),
    pinCancel: document.querySelector("#pin-cancel"),
  };

  const offlineController = globalThis.WORD_SEARCH_APP_OFFLINE.createOfflineController({
    status: document.querySelector("#offline-status"),
    icon: document.querySelector("#offline-icon"),
    updateNote: document.querySelector("#offline-update"),
    retry: document.querySelector("#offline-retry"),
    getTranslations,
  });
  const printController = globalThis.WORD_SEARCH_APP_PRINT.createPrintController({
    getPuzzle: () => state.puzzle,
    getSavedBatch: () => teacherController.savedWorksheet(puzzleProgressKey(state.puzzle))?.printBatch,
    saveBatch: batch => teacherController.saveBatch(puzzleProgressKey(state.puzzle), batch),
    getTranslations,
    isCurrentActivityReady,
    requireCurrentActivity,
    openModal,
    closeModal,
    trapModalFocus,
  });

  function findPuzzleWordById(wordId) {
    return state.puzzle?.words.find(word => word.id === wordId) || null;
  }

  function getDefinitionTextForWordId(wordId) {
    const word = findPuzzleWordById(wordId);
    return word ? definitionForWord(word, getPuzzleSourceLang(), state.puzzle.keepAccents) : "";
  }

  function isAnswerHidden(wordId) {
    return state.puzzle.definitionMode && !state.finishedEarly && state.mode !== "teacher" && !state.foundWordIds.has(wordId) &&
      !(state.timerExpired && state.reviewWordIds.includes(wordId));
  }

  function resetWordDefinitionModalContent() {
    if (!dom.wordDefinitionTitle || !dom.wordDefinitionText) return;
    const t = TRANSLATIONS[state.lang];
    dom.wordDefinitionTitle.textContent = t.word_definition_placeholder_title;
    dom.wordDefinitionText.textContent = t.word_definition_placeholder_text;
    if (dom.wordDefinitionFound) dom.wordDefinitionFound.hidden = true;
  }

  // Voices are installed per device. Without one for the puzzle's language the
  // Listen button stays hidden rather than reading in the wrong accent.
  const SPEECH_LANG_TAGS = { ca: "ca-ES", es: "es-ES", en: "en-GB" };

  function findSpeechVoice(lang) {
    const voices = globalThis.speechSynthesis?.getVoices?.() || [];
    // Offline voices first, then the plain-named ones (Mónica, Montse, Daniel) over Apple's
    // character voices such as "Grandpa (Spanish (Spain))".
    // ponytail: name heuristic; add a voice picker if it reads badly on some device.
    const rank = voice => (voice.localService ? 2 : 0) + (voice.name.includes("(") ? 0 : 1);
    const sameLang = voices
      .filter(voice => voice.lang.toLowerCase().replace("_", "-").startsWith(lang))
      .sort((left, right) => rank(right) - rank(left));
    return sameLang.find(voice => voice.lang.replace("_", "-") === SPEECH_LANG_TAGS[lang]) || sameLang[0] || null;
  }

  function speakActiveDefinition() {
    const word = findPuzzleWordById(state.activeDefinitionWordId);
    const voice = findSpeechVoice(getPuzzleSourceLang());
    if (!word || !voice) return;
    const definition = getDefinitionTextForWordId(word.id);
    const text = isAnswerHidden(word.id) ? definition : [word.display, definition].filter(Boolean).join(". ");
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.voice = voice;
    utterance.lang = voice.lang;
    speechSynthesis.cancel();
    speechSynthesis.speak(utterance);
  }

  function closeWordDefinitionModal(options) {
    globalThis.speechSynthesis?.cancel();
    state.activeDefinitionWordId = null;
    state.reviewWordIds = [];
    state.reviewIndex = 0;
    resetWordDefinitionModalContent();
    closeModal(dom.wordDefinitionModal, options);
  }

  function renderDefinitionHint(wordId, reviewing) {
    const button = dom.wordDefinitionHint;
    const note = dom.wordDefinitionHintNote;
    const { hintsAllowed } = state.puzzle;
    button.hidden = reviewing || !isStudentSessionActive() || state.mode !== "student" ||
      state.foundWordIds.has(wordId) || hintsAllowed === 0;
    const repeat = Boolean(state.hintStages[wordId]);
    button.disabled = hintsAllowed > 0 && state.hintsRemaining === 0 && !repeat;
    note.hidden = button.hidden || hintsAllowed === -1;
    if (note.hidden) {
      note.textContent = "";
      return;
    }
    const t = getTranslations();
    const availableHintNote = repeat ? t.word_hint_repeat : t.word_hint_cost;
    note.textContent = button.disabled ? t.word_hint_empty : availableHintNote;
  }

  function renderWordDefinitionModal() {
    if (!dom.wordDefinitionModal || !state.activeDefinitionWordId) return;
    const word = findPuzzleWordById(state.activeDefinitionWordId);
    const definitionText = getDefinitionTextForWordId(state.activeDefinitionWordId);
    const reviewing = state.reviewWordIds.length > 0;
    if (!word || (!definitionText && !reviewing)) {
      closeWordDefinitionModal({ restoreFocus: false });
      return;
    }
    const hiddenAnswer = isAnswerHidden(word.id);
    dom.wordDefinitionTitle.textContent = hiddenAnswer ? getTranslations().definition_question : word.display;
    dom.wordDefinitionText.textContent = definitionText;
    dom.wordDefinitionKicker.hidden = !definitionText;
    dom.wordDefinitionText.hidden = !definitionText;
    dom.wordDefinitionTitle.lang = hiddenAnswer ? state.lang : getPuzzleSourceLang();
    dom.wordDefinitionText.lang = getPuzzleSourceLang();
    if (dom.wordDefinitionListen) dom.wordDefinitionListen.hidden = !findSpeechVoice(getPuzzleSourceLang());
    if (dom.wordDefinitionFound) {
      dom.wordDefinitionFound.hidden = !state.foundWordIds.has(word.id);
    }
    const showLocation = reviewing && !state.foundWordIds.has(word.id);
    dom.wordReviewLocation.hidden = !showLocation;
    if (showLocation) {
      const { cells } = state.puzzle.placements.find(placement => placement.wordId === word.id);
      renderPreviewGrid(dom.wordReviewGrid, cells);
      const first = cells[0];
      const last = cells[cells.length - 1];
      dom.wordReviewPath.textContent = getTranslations().review_path
        .replace("{r1}", first.row + 1).replace("{c1}", first.col + 1)
        .replace("{r2}", last.row + 1).replace("{c2}", last.col + 1);
    }
    dom.wordDefinitionModal.setAttribute("aria-describedby", showLocation
      ? "word-definition-text word-review-path" : "word-definition-text");
    renderDefinitionHint(word.id, reviewing);
    dom.wordDefinitionSearch.hidden = !hiddenAnswer || !isStudentSessionActive() || reviewing;
    dom.wordReviewProgress.hidden = !reviewing;
    dom.wordReviewNext.hidden = !reviewing;
    const closeIsPrimary = !reviewing && dom.wordDefinitionSearch.hidden;
    dom.wordDefinitionClose.classList.toggle("primary-button", closeIsPrimary);
    dom.wordDefinitionClose.classList.toggle("ghost-button", !closeIsPrimary);
    if (reviewing) {
      const t = getTranslations();
      dom.wordReviewProgress.textContent = t.review_progress
        .replace("{current}", state.reviewIndex + 1).replace("{total}", state.reviewWordIds.length);
      dom.wordReviewNext.textContent = state.reviewIndex < state.reviewWordIds.length - 1 ? t.review_next : t.review_finish;
    }
  }

  function getReviewWords() {
    const puzzle = state.puzzle;
    if (!puzzle || (!state.finishedEarly && !state.timerExpired && state.foundWordIds.size !== puzzle.words.length)) return [];
    const partial = state.foundWordIds.size < puzzle.words.length;
    const words = puzzle.words
      .filter(word => partial ? !state.foundWordIds.has(word.id) : getDefinitionTextForWordId(word.id))
      .sort((a, b) => (state.hintStages[b.id] || 0) - (state.hintStages[a.id] || 0));
    return partial ? words : words.slice(0, 2);
  }

  function openWordDefinition(wordId, { review = false } = {}) {
    if (!state.puzzle) return;
    if (!review && !getDefinitionTextForWordId(wordId)) return;
    if (!review) {
      state.reviewWordIds = [];
      state.reviewIndex = 0;
    }
    state.activeDefinitionWordId = wordId;
    renderWordDefinitionModal();
    const focusTarget = review ? dom.wordDefinitionTitle
      : dom.wordDefinitionSearch.hidden ? dom.wordDefinitionClose : dom.wordDefinitionSearch;
    openModal(dom.wordDefinitionModal, focusTarget);
  }

  function startWordReview(trigger, wordId) {
    const ids = getReviewWords().map(word => word.id);
    const index = wordId ? ids.indexOf(wordId) : 0;
    if (!ids[index]) return;
    state.reviewWordIds = ids;
    state.reviewIndex = index;
    // Safari does not focus a tapped button. Give the dialog the exact
    // return target, including an individual word inside the open list.
    trigger.focus({ preventScroll: true });
    openWordDefinition(state.reviewWordIds[state.reviewIndex], { review: true });
  }
  dom.reviewWordsButton.addEventListener("click", event => startWordReview(event.currentTarget));
  dom.completionMissingWords.addEventListener("click", event => {
    const button = event.target.closest("button[data-word-id]");
    if (button) startWordReview(button, button.dataset.wordId);
  });
  dom.wordReviewNext.addEventListener("click", () => {
    if (state.reviewIndex >= state.reviewWordIds.length - 1) {
      closeWordDefinitionModal();
      return;
    }
    globalThis.speechSynthesis?.cancel();
    state.activeDefinitionWordId = state.reviewWordIds[++state.reviewIndex];
    renderWordDefinitionModal();
    dom.wordDefinitionTitle.focus();
  });

  function renderPreviewGrid(container, highlightedCells) {
    const solution = new Set(highlightedCells.map(cell => `${cell.row}:${cell.col}`));
    container.style.setProperty("--preview-size", state.puzzle.actualSize);
    container.lang = getPuzzleSourceLang();
    container.replaceChildren(...state.puzzle.grid.map((letters, row) => {
      const line = document.createElement("div");
      line.setAttribute("role", "row");
      letters.forEach((letter, col) => {
        const cell = document.createElement("span");
        cell.setAttribute("role", "cell");
        cell.textContent = letter;
        cell.className = "teacher-preview-cell";
        if (solution.has(`${row}:${col}`)) cell.classList.add("is-solution");
        line.appendChild(cell);
      });
      return line;
    }));
  }

  let previewPuzzle = null;
  let previewLanguage = null;
  let previewSolution = false;
  function renderTeacherPreview({ force = false } = {}) {
    if (!state.puzzle) return;
    const changed = previewPuzzle !== state.puzzle;
    if (changed) {
      dom.teacherReadyNote.dataset.t = "teacher_ready_note";
      dom.teacherReadyNote.textContent = getTranslations().teacher_ready_note;
      previewSolution = false;
      dom.teacherPreview.open = true;
    }
    if (!changed && previewLanguage === state.lang && !force) return;
    previewPuzzle = state.puzzle;
    previewLanguage = state.lang;
    const t = getTranslations();
    const solution = previewSolution ? state.puzzle.placements.flatMap(placement => placement.cells) : [];
    dom.teacherPreviewGrid.setAttribute("aria-label", t.teacher_preview);
    renderPreviewGrid(dom.teacherPreviewGrid, solution);
    dom.teacherPreviewWords.lang = getPuzzleSourceLang();
    dom.teacherPreviewWords.replaceChildren(...state.puzzle.words.map(word => {
      const item = document.createElement("li");
      item.textContent = wordListText(word, state.puzzle.definitionMode, previewSolution);
      return item;
    }));
    dom.teacherPreviewSolution.textContent = previewSolution ? t.btn_hide_solution : t.btn_show_solution;
    dom.teacherPreviewSolution.setAttribute("aria-pressed", String(previewSolution));
  }
  dom.teacherPreviewSolution.addEventListener("click", () => {
    previewSolution = !previewSolution;
    renderTeacherPreview({ force: true });
  });

  // Promise-based replacement for window.confirm: resolves true/false and reuses
  // the shared modal controller (focus trap, restore, Escape/overlay to cancel).
  function confirmDialog({ title, message, confirmLabel, cancelLabel, pauseClock = false, focusCancel = false } = {}) {
    const overlay = dom.confirmModal;
    const t = TRANSLATIONS[state.lang];
    if (!overlay || !dom.confirmModalConfirm || !dom.confirmModalCancel) {
      return Promise.resolve(typeof window.confirm === "function" ? window.confirm(message || "") : true);
    }
    if (dom.confirmModalTitle) dom.confirmModalTitle.textContent = title || t.confirm_title;
    if (dom.confirmModalText) dom.confirmModalText.textContent = message || "";
    dom.confirmModalConfirm.textContent = confirmLabel || t.btn_confirm;
    dom.confirmModalCancel.textContent = cancelLabel || t.btn_cancel;

    return new Promise(resolve => {
      let settled = false;
      const finish = result => {
        if (settled) return;
        settled = true;
        overlay.removeEventListener("keydown", onKeydown);
        overlay.removeEventListener("click", onOverlayClick);
        dom.confirmModalConfirm.removeEventListener("click", onConfirm);
        dom.confirmModalCancel.removeEventListener("click", onCancel);
        closeModal(overlay);
        resolve(result);
      };
      const onConfirm = () => finish(true);
      const onCancel = () => finish(false);
      const onOverlayClick = event => { if (event.target === overlay) finish(false); };
      const onKeydown = event => {
        trapModalFocus(event, overlay);
        if (event.key === "Escape") { event.preventDefault(); finish(false); }
      };
      dom.confirmModalConfirm.addEventListener("click", onConfirm);
      dom.confirmModalCancel.addEventListener("click", onCancel);
      overlay.addEventListener("click", onOverlayClick);
      overlay.addEventListener("keydown", onKeydown);
      openModal(overlay, pauseClock || focusCancel ? dom.confirmModalCancel : dom.confirmModalConfirm, { pauseClock });
    });
  }

  // Loading an example can replace both a draft and a game. Ask once, before
  // changing either. Opening the saved copy of the same grid resumes its game.
  function replacementPrompt({ message, snapshot, confirmLabel } = {}) {
    const game = state.previousGame || gameSummary(state);
    if (!game || game.finished || (snapshot && matchesPuzzleKey(game.key || puzzleProgressKey(state.puzzle), snapshot))) {
      return message ? { message } : null;
    }
    const warning = getTranslations().msg_replace_game
      .replace("{found}", game.found)
      .replace("{total}", game.total)
      .replace("{title}", () => game.title);
    return { message: message ? `${message} ${warning}` : warning, confirmLabel, focusCancel: true };
  }

  function buildTeacherReadyMeta(puzzle) {
    const t = TRANSLATIONS[state.lang];
    const difficultyLabel = t[`diff_${puzzle.difficulty}`] || puzzle.difficultyLabel;
    const parts = [formatCount(t, "teacher_ready_meta", puzzle.words.length)
      .replace(/\{size\}/g, puzzle.actualSize)
      .replace("{difficulty}", difficultyLabel)];
    if (puzzle.timerDuration > 0) parts.push(formatTimerSummary(puzzle.timerDuration, t));
    if (puzzle.definitionMode) parts.push(t.definition_mode);
    if (puzzle.keepAccents) parts.push(t.keep_accents);
    // Unlimited hints are the default; a limit is worth confirming before class.
    if (puzzle.hintsAllowed !== -1) parts.push(`${t.hints_label}: ${formatHintsSummary(puzzle.hintsAllowed, t)}`);
    return parts.join(" · ");
  }

  function updateTeacherReadyCard() {
    const ready = isCurrentActivityReady();
    dom.tabStudent.setAttribute("aria-disabled", String(!ready));
    dom.studentTabHelp.hidden = ready;
    if (ready) {
      dom.tabStudent.removeAttribute("aria-describedby");
    } else {
      const helpKey = state.puzzle ? "student_tab_pending" : "student_tab_unavailable";
      dom.studentTabHelp.dataset.t = helpKey;
      dom.studentTabHelp.textContent = TRANSLATIONS[state.lang][helpKey];
      dom.tabStudent.setAttribute("aria-describedby", "student-tab-help");
    }
    if (!dom.teacherReadyCard) return;
    dom.teacherReadyCard.hidden = !state.puzzle;
    if (!state.puzzle) return;
    dom.teacherReadyTopic.textContent = state.puzzle.title;
    dom.teacherReadyTopic.lang = getPuzzleSourceLang();
    dom.teacherReadyMeta.textContent = buildTeacherReadyMeta(state.puzzle);
    const pending = hasPendingChanges();
    dom.teacherPreview.hidden = pending;
    renderTeacherPreview();
    dom.teacherPendingChanges.hidden = !pending;
    dom.teacherReadyNote.hidden = pending;
    dom.accentSetup.hidden = pending || !state.puzzle.keepAccents;
    dom.teacherReadyCard.classList.toggle("has-pending-changes", pending);
    [dom.teacherOpenStudentButton, dom.teacherShareButton, dom.teacherPrintButton, dom.teacherPrintSolutionButton, dom.teacherVariantsButton, dom.saveWorksheetButton]
      .forEach(button => { if (button) button.disabled = pending || state.generating || state.workspaceConflict; });
  }

  function readTeacherForm() {
    return {
      lang: state.lang,
      sourceLang: state.formSourceLang || (dom.wordsInput.value.trim() ? dom.vocabularyLang.value : undefined),
      title: dom.titleInput.value,
      words: dom.wordsInput.value,
      difficulty: dom.difficultyInput.value,
      size: dom.sizeInput.value,
      timer: dom.timerInput.value,
      hints: dom.hintsInput.value,
      definitionMode: dom.definitionMode.checked,
      keepAccents: dom.keepAccents.checked,
      formTemplate: dom.formTemplateInput.value,
    };
  }

  // Results fill the pre-filled link's questions by position (name, surname, result,
  // topic), so show the teacher's own example values in that order to catch a mismatch.
  function syncFormTemplateFeedback() {
    const value = dom.formTemplateInput.value.trim();
    const t = TRANSLATIONS[state.lang];
    const parsed = value ? parseFormEntries(value) : null;
    const invalid = Boolean(value && !parsed);
    const tooFew = parsed && parsed.entries.length < 4;
    const errorEl = document.querySelector("#form-url-error");
    if (errorEl) {
      errorEl.style.display = invalid ? "block" : "none";
      errorEl.textContent = invalid ? t.form_url_invalid : "";
    }
    dom.formTemplateInput.setAttribute("aria-invalid", String(Boolean(invalid || tooFew)));
    if (!dom.formUrlMapping) return;
    dom.formUrlMapping.hidden = !parsed;
    if (!parsed) return;
    const example = new URL(value).searchParams;
    dom.formUrlMapping.className = tooFew ? "status-message is-warning" : "sample-note";
    dom.formUrlMapping.textContent = tooFew
      ? t.form_mapping_short.replace("{count}", parsed.entries.length)
      : parsed.entries.slice(0, 4).reduce(
        (text, entry, index) => text.replace(`{${index + 1}}`, (example.get(entry) || "…").slice(0, 24)),
        t.form_mapping
      );
  }

  function legacyDraftLanguage(form) {
    if (!form.words.trim()) return null;
    const previous = state.generatedForm;
    if (previous && state.puzzle) {
      if (previous.words === form.words) return state.puzzle.sourceLang;
      // Old drafts recorded only the menu language. Match an edited list to
      // its reviewed sheet by both title and vocabulary before using its language.
      if (previous.title === form.title) {
        const original = new Set(state.puzzle.words.map(word => word.display));
        if (CORE.splitWordEntries(form.words).some(entry => original.has(entry.word))) return state.puzzle.sourceLang;
      }
    }
    return form.lang;
  }

  function writeTeacherForm(form) {
    setFormSourceLang(form.sourceLang || legacyDraftLanguage(form));
    dom.titleInput.value = form.title;
    dom.wordsInput.value = form.words;
    dom.difficultyInput.value = form.difficulty;
    dom.sizeInput.value = form.size;
    dom.timerInput.value = form.timer;
    dom.hintsInput.value = form.hints;
    dom.definitionMode.checked = form.definitionMode === true;
    dom.keepAccents.checked = form.keepAccents === true;
    dom.formTemplateInput.value = form.formTemplate;
    syncFormTemplateFeedback();
    syncDifficultyPresetState();
    teacherController.syncWordsUi({ notifyChange: false });
  }

  function hasPendingChanges() {
    if (!state.puzzle || !state.generatedForm) return false;
    const current = readTeacherForm();
    // A UI language switch does not change the activity's vocabulary.
    return Object.keys(current).some(key => key !== "lang" && current[key] !== state.generatedForm[key]);
  }

  function isCurrentActivityReady() {
    return Boolean(!state.generating && !state.workspaceConflict && state.puzzle && state.generatedForm) && !hasPendingChanges();
  }

  function requireCurrentActivity() {
    if (isCurrentActivityReady()) return true;
    updateTeacherReadyCard();
    const messageKey = state.puzzle ? "activity_pending" : "student_tab_unavailable";
    setStatus(TRANSLATIONS[state.lang][messageKey], "warning");
    dom.generateButton.focus();
    return false;
  }

  function saveWorkspace() {
    if (state.restoring || !checkWorkspace()) return;
    let saved = true;
    const savingDraft = state.activeTab === "teacher" && state.draftNeedsSave;
    if (savingDraft) {
      saved = saveDraft(readTeacherForm(), workspaceStorage);
      state.draftNeedsSave = !saved;
    }
    if (state.puzzle && state.generatedForm && !state.previousGame) {
      saved = saveActivity({ key: puzzleProgressKey(state.puzzle), form: state.generatedForm, activeTab: state.activeTab }, workspaceStorage) && saved;
    }
    if (savingDraft || !saved) {
      dom.draftStatus.hidden = false;
      dom.draftStatus.textContent = TRANSLATIONS[state.lang][saved ? "draft_saved" : "msg_storage_unavailable"];
      dom.draftStatus.classList.toggle("is-error", !saved);
    }
  }

  function checkWorkspace() {
    if (state.workspaceConflict) return false;
    try { return workspaceStorage.check(); } catch { return true; }
  }

  function suspendWorkspace() {
    state.workspaceConflict = true;
    stopTimer();
    state.timerPaused = true;
    state.dragSelection = null;
    state.clickAnchor = null;
    state.previewCells = [];
    closeWordDefinitionModal({ restoreFocus: false });
    printController.cancel();
    document.querySelectorAll(".modal-overlay").forEach(modal => closeModal(modal, { restoreFocus: false }));
    document.querySelector(".page-shell").inert = true;
    openModal(document.querySelector("#workspace-conflict-modal"), document.querySelector("#workspace-reload"));
  }

  function onTeacherFormChange(event) {
    if (state.restoring || state.activeTab !== "teacher") return;
    // The library search field sits inside the panel but belongs to its own form.
    if (event && event.target.form !== dom.form) return;
    if (!state.formSourceLang && dom.wordsInput.value.trim()) setFormSourceLang(dom.vocabularyLang.value);
    updateTeacherReadyCard();
    // The ready card already says the activity changed; the status line stays free.
    if (hasPendingChanges()) {
      // Once a shared activity is edited locally, reloading must recover that
      // draft instead of treating the original link as a fresh navigation.
      clearSharedPuzzleUrl();
      state.keepDraftFromLink = false;
    }
    if (!state.keepDraftFromLink) state.draftNeedsSave = true;
    saveWorkspace();
  }

  function clearSharedPuzzleUrl() {
    const currentUrl = new URL(window.location.href);
    if (readSharedPuzzleParam(currentUrl) === null) return;
    clearSharedPuzzleParams(currentUrl);
    window.history.replaceState(null, "", `${currentUrl.pathname}${currentUrl.search}${currentUrl.hash}`);
  }

  function updateHintPicker() {
    const t = TRANSLATIONS[state.lang];
    const wordId = dom.hintWordSelect.value;
    const stage = state.hintStages[wordId] || 0;
    const canSpend = state.puzzle.hintsAllowed === -1 || state.hintsRemaining > 0;
    dom.hintStartButton.disabled = !canSpend && stage < 1;
    dom.hintDirectionButton.disabled = stage < 1 || (!canSpend && stage < 2);
    dom.hintExplanation.textContent = state.puzzle.hintsAllowed === -1
      ? t.hint_unlimited_note
      : formatCount(t, "hint_cost_note", state.hintsRemaining);
  }

  function openHintPicker(event) {
    if (!canInteractWithPuzzle() || dom.hintButton.disabled) return;
    // Safari does not focus a clicked button. Preserve the actual entry point:
    // the button on a tap, or the current grid cell for the H shortcut.
    if (event?.currentTarget === dom.hintButton) dom.hintButton.focus({ preventScroll: true });
    const unsolved = state.puzzle.words.filter(word => !state.foundWordIds.has(word.id));
    if (!unsolved.length) return;
    dom.hintWordLabel.textContent = state.puzzle.definitionMode ? getTranslations().hint_choose_definition : getTranslations().hint_choose_word;
    dom.hintWordSelect.replaceChildren(...unsolved.map(word => {
      const option = document.createElement("option");
      option.value = word.id;
      option.textContent = wordListText(word, state.puzzle.definitionMode);
      option.lang = getPuzzleSourceLang();
      return option;
    }));
    const selected = unsolved.find(word => word.id === state.boardDefinitionWordId &&
      (state.hintsRemaining !== 0 || state.hintStages[word.id]))
      || unsolved.find(word => word.id === state.selectedHintWordId)
      || (state.hintsRemaining === 0 && unsolved.find(word => state.hintStages[word.id]));
    if (selected) dom.hintWordSelect.value = selected.id;
    updateHintPicker();
    openModal(dom.hintModal, dom.hintWordSelect);
  }

  function showHintOnGrid(wordId, level) {
    clearSelection();
    if (useHint(wordId, level)) {
      focusGridCell(setFocusedCell(state.hintCell), { reveal: true });
    } else if (!state.workspaceConflict) {
      dom.hintButton.focus();
    }
  }

  dom.wordDefinitionSearch.addEventListener("click", () => {
    if (dom.wordDefinitionSearch.hidden || !state.activeDefinitionWordId || !isStudentSessionActive()) return;
    state.boardDefinitionWordId = state.activeDefinitionWordId;
    state.hintCell = null;
    state.hintDirectionCell = null;
    state.boardFlash = null;
    closeWordDefinitionModal({ restoreFocus: false });
    saveStudentProgress();
    if (state.workspaceConflict) return;
    dom.gridDefinition.scrollIntoView({ block: "start", inline: "nearest", behavior: "instant" });
    focusGridCell(state.focusedCell, { reveal: true });
  });

  dom.wordDefinitionHint.addEventListener("click", () => {
    const wordId = state.activeDefinitionWordId;
    if (!wordId || dom.wordDefinitionHint.hidden || dom.wordDefinitionHint.disabled) return;
    closeWordDefinitionModal({ restoreFocus: false });
    showHintOnGrid(wordId, state.hintStages[wordId] || 1);
  });
  dom.hintWordSelect.addEventListener("change", updateHintPicker);
  [dom.hintStartButton, dom.hintDirectionButton].forEach((button, index) => {
    button.addEventListener("click", () => {
      const wordId = dom.hintWordSelect.value;
      closeModal(dom.hintModal, { restoreFocus: false });
      showHintOnGrid(wordId, index + 1);
    });
  });
  dom.hintCloseButton.addEventListener("click", () => closeModal(dom.hintModal));
  dom.activeHintDirection.addEventListener("click", () => {
    showHintOnGrid(state.selectedHintWordId, 2);
  });
  dom.activeHintHide.addEventListener("click", () => {
    state.hintCell = null;
    state.hintDirectionCell = null;
    state.boardFlash = null;
    saveStudentProgress();
    render();
    dom.hintButton.focus();
  });
  dom.hintModal.addEventListener("click", event => {
    if (event.target === event.currentTarget) closeModal(dom.hintModal);
  });
  dom.hintModal.addEventListener("keydown", event => {
    trapModalFocus(event, dom.hintModal);
    if (event.key === "Escape") {
      event.preventDefault();
      closeModal(dom.hintModal);
    }
  });

  const DIFFICULTY_PRESETS = {
    inicial: { difficulty: "easy",   size: "8",  timer: "0",   hints: "-1" },
    facil:   { difficulty: "easy",   size: "10", timer: "900", hints: "5" },
    mitja:   { difficulty: "medium", size: "12", timer: "600", hints: "3" },
    dificil: { difficulty: "hard",   size: "16", timer: "300", hints: "1" },
  };

  function applyDifficultyPreset(name) {
    const preset = DIFFICULTY_PRESETS[name];
    if (!preset) return;
    dom.difficultyInput.value = preset.difficulty;
    dom.sizeInput.value = preset.size;
    if (dom.timerInput) dom.timerInput.value = preset.timer;
    if (dom.hintsInput) dom.hintsInput.value = preset.hints;
    syncDifficultyPresetState();
    teacherController.updateWordsHelper();
    onTeacherFormChange();
  }

  // The four presets and the four advanced selects write the same four values, so the
  // collapsed <details> now reports what is actually set rather than a fixed label.
  // Without this, touching any select silently un-highlighted every preset.
  function buildAdvancedSettingsSummary() {
    const t = TRANSLATIONS[state.lang];
    const rawSize = dom.sizeInput.value;
    const size = rawSize === "auto" ? t.size_auto : `${rawSize} × ${rawSize}`;
    const timer = formatTimerSummary(Number(dom.timerInput?.value) || 0, t);
    const hints = `${t.hints_label}: ${formatHintsSummary(Number(dom.hintsInput?.value), t)}`;
    return [t[`diff_${dom.difficultyInput.value}`], size, timer, hints].filter(Boolean).join(" · ");
  }

  function syncDifficultyPresetState() {
    if (dom.advancedSettingsSummary) {
      dom.advancedSettingsSummary.textContent = buildAdvancedSettingsSummary();
    }
    dom.presetBtns.forEach(button => {
      const preset = DIFFICULTY_PRESETS[button.dataset.preset];
      const isActive = Boolean(preset) &&
        dom.difficultyInput.value === preset.difficulty &&
        dom.sizeInput.value === preset.size &&
        dom.timerInput?.value === preset.timer &&
        dom.hintsInput?.value === preset.hints;
      button.classList.toggle("is-active", isActive);
      button.setAttribute("aria-pressed", String(isActive));
    });
  }

  function applyTheme(theme) {
    const next = THEMES.includes(theme) ? theme : DEFAULT_THEME;
    state.theme = next;
    document.documentElement.dataset.theme = next;
    dom.themeBtns.forEach(btn => {
      const isActive = btn.dataset.theme === next;
      btn.classList.toggle("is-active", isActive);
      btn.setAttribute("aria-pressed", String(isActive));
    });
    saveThemeToStorage(next);
  }

  // High-contrast is driven by a single source of truth — the data-contrast
  // attribute — fed by either the OS `prefers-contrast` query or this toggle.
  function applyContrast(mode, { persist = true } = {}) {
    const next = mode === "high" ? "high" : "normal";
    document.documentElement.dataset.contrast = next;
    if (dom.contrastToggle) dom.contrastToggle.setAttribute("aria-pressed", String(next === "high"));
    if (persist) saveContrastToStorage(next);
  }

  function updateLanguage(lang, { persist = true } = {}) {
    state.lang = lang;
    setFormSourceLang(state.formSourceLang);
    if (persist) saveLangToStorage(lang);
    document.documentElement.lang = lang;
    document.title = TRANSLATIONS[lang].page_title;
    if (dom.metaDescription) dom.metaDescription.setAttribute("content", TRANSLATIONS[lang].page_description);
    const publicUrl = lang === "ca"
      ? "https://epuig83.github.io/word-search/"
      : `https://epuig83.github.io/word-search/${lang}.html`;
    if (dom.canonicalLink) dom.canonicalLink.href = publicUrl;
    if (dom.ogTitle) dom.ogTitle.setAttribute("content", TRANSLATIONS[lang].page_title);
    if (dom.ogDescription) dom.ogDescription.setAttribute("content", TRANSLATIONS[lang].social_description);
    if (dom.ogSiteName) dom.ogSiteName.setAttribute("content", TRANSLATIONS[lang].site_name);
    if (dom.ogLocale) dom.ogLocale.setAttribute("content", TRANSLATIONS[lang].og_locale);
    if (dom.ogUrl) dom.ogUrl.setAttribute("content", publicUrl);
    if (dom.twitterTitle) dom.twitterTitle.setAttribute("content", TRANSLATIONS[lang].page_title);
    if (dom.twitterDescription) dom.twitterDescription.setAttribute("content", TRANSLATIONS[lang].social_description);
    if (dom.structuredData) {
      try {
        const structuredData = JSON.parse(dom.structuredData.textContent);
        structuredData.name = TRANSLATIONS[lang].page_title;
        structuredData.description = TRANSLATIONS[lang].page_description;
        structuredData.inLanguage = lang;
        structuredData.url = publicUrl;
        dom.structuredData.textContent = JSON.stringify(structuredData);
      } catch {
        // Keep the valid server-rendered JSON-LD if an extension altered it.
      }
    }
    const currentUrl = new URL(window.location.href);
    if (readSharedPuzzleParam(currentUrl) === null) {
      currentUrl.searchParams.delete("lang");
      let localizedPath = currentUrl.pathname;
      if (currentUrl.protocol === "file:") {
        // Browsers let file: pages rewrite only their query and hash, so a copy
        // opened from disk keeps its page and carries the choice in ?lang.
        currentUrl.searchParams.set("lang", lang);
      } else {
        const directory = currentUrl.pathname.endsWith("/")
          ? currentUrl.pathname
          : currentUrl.pathname.slice(0, currentUrl.pathname.lastIndexOf("/") + 1);
        localizedPath = lang === "ca" ? directory : `${directory}${lang}.html`;
      }
      window.history.replaceState(null, "", `${localizedPath}${currentUrl.search}${currentUrl.hash}`);
    }
    // #status-message carries data-t for its default text, so the loop below would
    // replace an error with it. Translate the message on screen instead, when it is
    // a fixed string; a message with filled-in values keeps its text.
    const statusText = dom.statusMessage.textContent.trim();
    const statusKey = statusText && Object.keys(TRANSLATIONS[lang])
      .find(key => Object.values(TRANSLATIONS).some(strings => strings[key] === statusText));
    document.querySelectorAll("[data-t]").forEach(el => {
      const key = el.getAttribute("data-t");
      if (TRANSLATIONS[lang][key]) el.textContent = TRANSLATIONS[lang][key];
    });
    dom.statusMessage.textContent = statusKey ? TRANSLATIONS[lang][statusKey] : statusText;
    dom.titleInput.placeholder = TRANSLATIONS[lang].field_topic_placeholder;
    dom.libSearch.placeholder = TRANSLATIONS[lang].lib_search_placeholder;
    dom.libSearch.setAttribute("aria-label", TRANSLATIONS[lang].lib_search_label);
    if (dom.pinInput) dom.pinInput.setAttribute("aria-label", TRANSLATIONS[lang].pin_input_label);
    if (dom.puzzleGrid) dom.puzzleGrid.setAttribute("aria-label", TRANSLATIONS[lang].grid_label);
    if (dom.boardTitle) dom.boardTitle.dataset.solutionSuffix = TRANSLATIONS[lang].print_solution_suffix;
    const nav = document.querySelector("nav[aria-label]");
    if (nav && TRANSLATIONS[lang].nav_sections) nav.setAttribute("aria-label", TRANSLATIONS[lang].nav_sections);
    const langSelector = document.querySelector(".lang-selector");
    if (langSelector && TRANSLATIONS[lang].lang_selector_label) langSelector.setAttribute("aria-label", TRANSLATIONS[lang].lang_selector_label);
    const themeSelector = document.querySelector(".theme-selector");
    if (themeSelector && TRANSLATIONS[lang].theme_label) themeSelector.setAttribute("aria-label", TRANSLATIONS[lang].theme_label);
    dom.langBtns.forEach(btn => {
      const isActive = btn.dataset.lang === lang;
      btn.classList.toggle("is-active", isActive);
      btn.setAttribute("aria-pressed", String(isActive));
    });
    state.activeCategory = null;
    teacherController.renderSampleOptions();
    syncDifficultyPresetState();
    teacherController.updateWordsHelper();
    teacherController.renderLibrary();
    render();
    renderWordDefinitionModal();
    offlineController.render();
    printController.updateLanguage();
    if (!state.activeDefinitionWordId) resetWordDefinitionModalContent();
    syncFormTemplateFeedback();
    onTeacherFormChange();
  }

  function setStatus(msg, tone) {
    const t = TRANSLATIONS[state.lang];
    dom.statusMessage.textContent = msg || t.status_default;
    // The default hint repeats the words helper and the success message repeats the
    // ready card, so both stay available to screen readers without a visible box.
    const quiet = !msg || msg === t.msg_success;
    dom.statusMessage.className = "status-message" + (tone ? ` is-${tone}` : "") + (quiet ? " visually-hidden" : "");
  }

  let announceTimeoutId = null;
  let pendingAnnouncement = "";

  function announce(msg) {
    if (!dom.srAnnounce || !msg) return;
    dom.srAnnounce.textContent = "";
    // Finding the last word announces "found X" and then the completion message in the
    // same tick. With a bare 50ms timer each call the second overwrote the first.
    pendingAnnouncement = pendingAnnouncement ? `${pendingAnnouncement}. ${msg}` : msg;
    clearTimeout(announceTimeoutId);
    announceTimeoutId = setTimeout(() => {
      dom.srAnnounce.textContent = pendingAnnouncement;
      pendingAnnouncement = "";
    }, 50);
  }

  function refreshDefaultPinWarning() {
    const isDefault = state.teacherPin === DEFAULT_TEACHER_PIN;
    if (dom.defaultPinWarning) dom.defaultPinWarning.hidden = !isDefault;
    // Only a PIN the teacher chose needs the old one; the default is not shown anywhere.
    if (dom.currentPinInput) {
      dom.currentPinInput.disabled = isDefault;
      dom.currentPinInput.closest(".field").hidden = isDefault;
    }
  }

  const teacherController = APP_TEACHER.createTeacherController({
    dom,
    state,
    getTranslations,
    sampleLangs: SAMPLE_LANGS,
    allCategoryId: ALL_CATEGORY_ID,
    maxGridSize: CORE.MAX_GRID_SIZE,
    minSampleWords: CORE.MIN_SAMPLE_WORDS,
    serializeWords,
    splitWordEntries: CORE.splitWordEntries,
    getDefinitionOverflows: CORE.getDefinitionOverflows,
    readActivityVocabulary,
    setFormSourceLang,
    generatePuzzle,
    currentWorksheet() {
      if (!requireCurrentActivity() || !checkWorkspace()) return null;
      const printBatch = printController.currentBatch();
      return {
        id: APP_HELPERS.generateSampleId(),
        title: state.puzzle.title,
        sourceLang: getPuzzleSourceLang(),
        snapshot: puzzleProgressKey(state.puzzle),
        ...(printBatch && { printBatch }),
        formTemplate: state.formTemplate,
      };
    },
    openWorksheet,
    replacementPrompt,
    maxDefinitionLength: CORE.MAX_DEFINITION_LENGTH,
    normalizeWord: CORE.normalizeWord,
    normalizeSampleTitle: APP_HELPERS.normalizeSampleTitle,
    libraryEntryKey: APP_HELPERS.libraryEntryKey,
    generateSampleId: APP_HELPERS.generateSampleId,
    mergeSamples: APP_HELPERS.mergeSamples,
    formatCount,
    sanitizeCustomSampleCollection: APP_STORAGE.sanitizeCustomSampleCollection,
    getBuiltInSamplePuzzles,
    getCustomSamplePuzzles,
    getVocabularyCategories,
    persistCustomSamples,
    setStatus,
    debounce,
    confirmDialog,
    syncFormTemplateFeedback,
    onFormChange: onTeacherFormChange,
  });

  const {
    checkMatch,
    render,
    renderGridHighlights,
    updateHintButton,
    useHint,
    resetFeedback,
  } = APP_BOARD.createBoardController({
    dom,
    state,
    getTranslations,
    sameCell,
    formatSecondsAsClock,
    formatCount,
    playElapsedSeconds,
    parseResultForm,
    getDefinitionTextForWordId,
    wordListText,
    openWordDefinition,
    renderWordDefinitionModal,
    getReviewWords,
    syncStudentStartOverlay,
    updateTeacherReadyCard,
    stopTimer,
    revealCompletionMessage,
    announce,
    updateTimerDisplay,
    prefersReducedMotion,
    canInteractWithPuzzle,
    onWordFound: saveStudentProgress,
    onHintUsed: saveStudentProgress,
  });

  const flashTimeouts = new Map();
  function flashShareButton(button, temporaryText) {
    if (!button) return;
    clearTimeout(flashTimeouts.get(button));
    button.textContent = temporaryText;
    flashTimeouts.set(button, setTimeout(() => {
      button.textContent = getTranslations().btn_share;
      flashTimeouts.delete(button);
    }, 2500));
  }

  const SHARE_URL_LONG_THRESHOLD = 1400;

  async function shareCurrentPuzzle(button) {
    if (!state.puzzle || !requireCurrentActivity()) return;
    const config = buildShareConfigFromPuzzle(state.puzzle);
    const encoded = encodePuzzleConfig(config);
    // A file: link would only open on this computer and would reveal its folders.
    const base = window.location.protocol === "file:" ? dom.canonicalLink.href : window.location.href;
    // Older offline releases strip accented vowels. Use a new entry page that
    // those workers pass through to the network before opening a v4 board.
    const shareUrl = state.puzzle.keepAccents ? new URL("accents.html", base) : new URL(base);
    shareUrl.search = "";
    // Fragments stay in the browser, so large activities never exceed the
    // hosting server's request-URL limit on a pupil's first visit.
    shareUrl.hash = new URLSearchParams({ p: encoded }).toString();
    const url = shareUrl.toString();
    const t = TRANSLATIONS[state.lang];
    const isLong = url.length > SHARE_URL_LONG_THRESHOLD;
    const nativeShare = typeof navigator.share === "function"
      ? payload => navigator.share(payload)
      : null;
    const writeText = typeof navigator.clipboard?.writeText === "function"
      ? text => navigator.clipboard.writeText(text)
      : null;
    // Clear feedback from the previous attempt before opening another share dialog.
    if (flashTimeouts.has(button)) {
      clearTimeout(flashTimeouts.get(button));
      flashTimeouts.delete(button);
      button.textContent = t.btn_share;
    }
    setStatus(null);
    const promptShare = typeof window.prompt === "function"
      ? (message, value) => window.prompt(message, value)
      : null;
    const prefersNativeShare = Boolean(globalThis.matchMedia?.("(pointer: coarse)")?.matches);
    let outcome;

    if (prefersNativeShare) {
      outcome = await shareUrlWithFallback({
        url,
        share: nativeShare,
        writeText,
        prompt: promptShare,
        promptMessage: t.msg_share_manual,
      });
    } else {
      outcome = await shareUrlWithFallback({
        url,
        writeText,
        prompt: null,
      });
      if (outcome === "unavailable") {
        outcome = await shareUrlWithFallback({
          url,
          share: nativeShare,
          prompt: promptShare,
          promptMessage: t.msg_share_manual,
        });
      }
    }

    if (outcome === "shared") {
      setStatus(isLong ? t.msg_share_url_long : t.msg_share_opened, isLong ? "warning" : "success");
      return;
    }

    if (outcome === "copied") {
      flashShareButton(button, t.btn_share_copied);
      setStatus(isLong ? t.msg_share_url_long : t.btn_share_copied, isLong ? "warning" : "success");
      return;
    }

    if (outcome === "prompted" && isLong) {
      setStatus(t.msg_share_url_long, "warning");
    } else if (outcome === "unavailable") {
      flashShareButton(button, t.msg_share_unavailable);
      setStatus(t.msg_share_unavailable, "error");
    }
  }

  function printCurrentPuzzle() {
    if (!requireCurrentActivity()) return;
    if (!state.puzzle) {
      setStatus(TRANSLATIONS[state.lang].msg_print_without_puzzle, "error");
      return;
    }

    if (printController.printSheet({ solution: false })) return;
    window.print();
  }

  // Prints the answer key on the isolated print sheet (one ring per word). Only a
  // board too big for one A4 sheet falls back to revealing the on-screen solution
  // (mode "teacher" drives body[data-mode]) and restoring the prior mode afterwards.
  function printAnswerKey() {
    if (!requireCurrentActivity()) return;
    if (!state.puzzle) {
      setStatus(TRANSLATIONS[state.lang].msg_print_without_puzzle, "error");
      return;
    }
    if (printController.printSheet({ solution: true })) return;
    // Fallback for boards too big for one sheet: print the on-screen answer key.
    const prevMode = state.mode;
    if (prevMode !== "teacher") {
      state.mode = "teacher";
      render();
    }
    const cleanup = () => {
      window.removeEventListener("afterprint", cleanup);
      if (state.mode !== prevMode) {
        state.mode = prevMode;
        render();
      }
    };
    window.addEventListener("afterprint", cleanup);
    window.print();
  }

  const sessionController = APP_SESSION.createSessionController({
    dom,
    state,
    getTranslations,
    openModal,
    closeModal,
    trapModalFocus,
    parseResultForm,
    buildFormSubmitUrl,
    saveTeacherPin: saveTeacherPinToStorage,
    refreshDefaultPinWarning,
    shouldShowStudentStartOverlay,
    focusStudentStartButton,
    focusGridCell,
    setFocusedCell,
    suspendPlayForTeacher() {
      tickTimer();
      stopTimer();
      state.dragSelection = null;
      clearSelection();
    },
    startTimer,
    clearSelection,
    render,
    updateHintButton,
    resetPuzzleProgress,
    closeWordDefinitionModal,
    printCurrentPuzzle,
    printAnswerKey,
    shareCurrentPuzzle,
    confirmDialog,
    async confirmSharedStart() {
      const prompt = replacementPrompt({ confirmLabel: getTranslations().btn_start_game });
      if (prompt && !(await confirmDialog(prompt))) return false;
      if (!checkWorkspace()) return false;
      state.previousGame = null;
      return true;
    },
    formatSecondsAsClock,
    formatCount,
    playElapsedSeconds,
    // Disabled tabs remain discoverable with arrow keys; activation must leave
    // focus in place instead of sending the user to the creation button.
    canOpenStudent: isCurrentActivityReady,
    onSessionChange() {
      if (state.activeTab === "teacher" && state.deferredTeacherDraft) {
        writeTeacherForm(state.deferredTeacherDraft);
        state.deferredTeacherDraft = null;
        updateTeacherReadyCard();
        dom.draftStatus.hidden = false;
        dom.draftStatus.textContent = TRANSLATIONS[state.lang].draft_restored;
      }
      saveStudentProgress();
    },
  });

  async function generatePuzzle({ triggerButton = dom.generateButton, replacementConfirmed = false } = {}) {
    if (state.generating || !dom.confirmModal.hidden || !checkWorkspace()) return;
    const t = TRANSLATIONS[state.lang];
    const { words, sourceLang } = readActivityVocabulary();
    const triggerLabel = triggerButton?.querySelector("[data-t]") || triggerButton;
    const originalTriggerText = triggerLabel?.textContent || "";

    if (!dom.titleInput.value.trim()) {
      // Said next to the field: the status line sits below the button, off-screen
      // once focus scrolls up to the topic.
      dom.titleError.hidden = false;
      dom.titleInput.setAttribute("aria-invalid", "true");
      dom.titleInput.focus();
      return;
    }
    dom.titleError.hidden = true;
    dom.titleInput.removeAttribute("aria-invalid");

    if (!teacherController.validateDefinitions(words)) return;

    if (words.length < 1) {
      setStatus(t.words_summary_empty, "error");
      dom.wordsInput.focus();
      return;
    }

    const formTemplate = dom.formTemplateInput.value.trim();
    const resultForm = formTemplate && parseFormEntries(formTemplate);
    if (formTemplate && (!resultForm || resultForm.entries.length < 4)) {
      const message = resultForm ? t.form_mapping_short.replace("{count}", resultForm.entries.length) : t.form_url_invalid;
      setStatus(message, "error");
      const formConfigDetails = document.querySelector("#form-config-details");
      if (formConfigDetails) formConfigDetails.open = true;
      dom.formTemplateInput?.focus?.();
      return;
    }

    const prompt = !replacementConfirmed && replacementPrompt({ confirmLabel: t.btn_generate });
    if (prompt && (!(await confirmDialog(prompt)) || !checkWorkspace())) return;

    const form = readTeacherForm();
    const previousFocus = document.activeElement;
    let completed = false;
    state.generating = true;
    const controls = [...document.querySelectorAll('.page-shell button, .page-shell input, .page-shell select, .page-shell textarea')];
    const previouslyDisabled = controls.map(control => control.disabled);
    controls.forEach(control => { control.disabled = true; });
    dom.form.setAttribute("aria-busy", "true");
    if (triggerLabel) triggerLabel.textContent = t.btn_generating || "...";

    try {
      const metadata = {
        title: form.title,
        requestedSize: form.size,
        timerDuration: Number(form.timer) || 0,
        hintsAllowed: Number(form.hints) || 0,
        definitionMode: form.definitionMode,
        keepAccents: form.keepAccents,
        sourceLang,
      };
      // Validate before doing work, then validate the complete snapshot before
      // replacing the reviewed activity or clearing any of its progress.
      encodePuzzleConfig(buildShareConfigFromPuzzle({ ...metadata, words, difficulty: form.difficulty, grid: [], placements: [] }, formTemplate));
      const puzzle = composePuzzle(await buildPuzzleDataAsync(words, form.size, form.difficulty, metadata, {
        cancelled: () => state.workspaceConflict,
      }));
      encodePuzzleConfig(buildShareConfigFromPuzzle(puzzle, formTemplate));
      if (!checkWorkspace()) return;
      state.puzzle = puzzle;
      setFormSourceLang(sourceLang);
      completed = true;
      state.studentName = { nom: "", cognoms: "" };
      state.formTemplate = formTemplate;
      state.generatedForm = form;
      state.keepDraftFromLink = false;
      state.draftNeedsSave = true;
      // A new puzzle is a new party; the damping is only meant to stop confetti
      // spamming within one puzzle.
      state.celebrationsInSession = 0;
      stopTimer();
      resetPuzzleProgress();
      // The URL must no longer point to the old shared board after regeneration.
      clearSharedPuzzleUrl();
      saveStudentProgress();
      setStatus(t.msg_success, "success");
      render();
    } catch (err) {
      if (err.message === "CANCELLED" || state.workspaceConflict) return;
      const wordTooLong = err.message?.startsWith("WORD_TOO_LONG:");
      // "Choose a larger size or Automatic" is impossible advice when Automatic
      // is already chosen: then the word is longer than the biggest board.
      const tooLongMsg = dom.sizeInput.value === "auto" ? t.msg_word_over_max : t.msg_puzzle_word_too_long;
      const errMsg = wordTooLong
        ? tooLongMsg.replace("{word}", err.message.slice("WORD_TOO_LONG:".length)).replace("{max}", CORE.MAX_GRID_SIZE)
        : err.message === "ACTIVITY_TOO_LARGE" ? t.msg_activity_too_large : (t.msg_puzzle_error || err.message);
      setStatus(errMsg, "error");
    } finally {
      state.generating = false;
      controls.forEach((control, index) => { control.disabled = previouslyDisabled[index]; });
      dom.form.removeAttribute("aria-busy");
      if (triggerLabel) triggerLabel.textContent = originalTriggerText;
      const generateLabel = dom.generateButton?.querySelector("[data-t]");
      if (generateLabel) generateLabel.textContent = t.btn_generate;
      syncDifficultyPresetState();
      teacherController.updateWordsHelper();
      updateTeacherReadyCard();
      // Finish the busy state and its layout changes before scrolling: WebKit
      // can cancel a smooth scroll when the ready controls are still changing.
      if (completed && !state.workspaceConflict && state.activeTab === "teacher" && dom.teacherReadyCard) {
        dom.teacherReadyCard.focus({ preventScroll: true });
        dom.teacherReadyCard.scrollIntoView({
          block: "start",
          behavior: prefersReducedMotion() ? "instant" : "smooth",
        });
      } else if (!state.workspaceConflict) previousFocus?.focus();
    }
  }

  dom.form.addEventListener("submit", e => {
    e.preventDefault();
    generatePuzzle({ triggerButton: e.submitter || dom.generateButton });
  });
  dom.form.addEventListener("input", onTeacherFormChange);
  dom.form.addEventListener("change", onTeacherFormChange);
  dom.finishTodayButton.addEventListener("click", finishForToday);
  teacherController.bindEvents();
  sessionController.bindEvents();

  window.addEventListener("storage", event => {
    if (workspaceStorage.handles(event.key)) checkWorkspace();
  });
  // Close the event-delivery gap before a stale tab can reset or edit the board.
  ["click", "keydown", "submit"].forEach(type => document.addEventListener(type, event => {
    if (event.target.closest?.("#workspace-conflict-modal")) return;
    if (state.generating || !checkWorkspace()) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  }, true));
  document.querySelector("#workspace-reload").addEventListener("click", () => {
    const url = new URL(location.href);
    clearSharedPuzzleParams(url);
    location.replace(url.href);
  });
  document.querySelector("#workspace-conflict-modal").addEventListener("keydown", event => {
    trapModalFocus(event, event.currentTarget);
  });

  if (dom.hintButton) {
    dom.hintButton.addEventListener("click", openHintPicker);
  }

  if (dom.pauseButton) {
    dom.pauseButton.addEventListener("click", () => {
      if (state.timerPaused) resumeTimer();
      else pauseTimer();
    });
  }

  window.addEventListener("keydown", event => {
    if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key !== "h" && event.key !== "H") return;
    const target = event.target;
    if (!(target instanceof Element) || !dom.puzzleGrid.contains(target)) return;
    if (!canInteractWithPuzzle() || !dom.hintButton || dom.hintButton.hidden || dom.hintButton.disabled) return;
    event.preventDefault();
    openHintPicker();
  });
  
  // The grid uses touch-action: none, so a second finger or a resting palm never
  // cancels the trace: only the pointer that started it may move or finish it. A touch
  // is not "primary" while a thumb holds the tablet, so that flag is not required; a
  // new pointer only takes over a press that has not started moving (a resting wrist).
  let handledGesturePointerId = null;
  dom.puzzleGrid.addEventListener("pointerdown", e => {
    const btn = e.target.closest(".grid-cell");
    if (!btn || e.button !== 0 || !canInteractWithPuzzle()) return;
    if (state.dragSelection?.moved && e.pointerId !== state.dragSelection.pointerId) return;
    handledGesturePointerId = null;
    state.lastBoardInputMode = e.pointerType === "touch" ? "touch" : "pointer";
    const cell = { row: +btn.dataset.row, col: +btn.dataset.col };
    setFocusedCell(cell);
    state.dragSelection = { start: cell, end: cell, moved: false, pointerId: e.pointerId };
  });

  // A finished word can render the end card under the finger. Suppress the
  // compatibility click so that it cannot press "Play again" on that card.
  dom.puzzleGrid.addEventListener("touchend", e => {
    if (e.cancelable) e.preventDefault();
  });

  // A plain click selects a cell, including activation by assistive technology.
  // Touch taps and drags already selected on release.
  dom.puzzleGrid.addEventListener("click", event => {
    if (event.detail > 0 && handledGesturePointerId !== null && event.pointerId === handledGesturePointerId) return;
    if (!canInteractWithPuzzle()) return;
    const cell = getGridCellFromElement(event.target);
    if (!cell) return;
    selectCell(cell);
    render();
  });

  let gridHighlightRafId = null;
  function scheduleGridHighlights() {
    if (!dom.gridCells || gridHighlightRafId !== null) return;
    gridHighlightRafId = requestAnimationFrame(() => {
      gridHighlightRafId = null;
      renderGridHighlights();
    });
  }

  window.addEventListener("pointermove", e => {
    if (!canInteractWithPuzzle()) return;
    if (!state.dragSelection && !state.clickAnchor) return;
    if (state.dragSelection && e.pointerId !== state.dragSelection.pointerId) return;
    const hovered = document.elementFromPoint(e.clientX, e.clientY);
    const btn = hovered?.closest(".grid-cell");
    const cell = btn ? { row: +btn.dataset.row, col: +btn.dataset.col } : null;
    if (state.dragSelection) {
      if (cell && (cell.row !== state.dragSelection.end.row || cell.col !== state.dragSelection.end.col)) {
        state.dragSelection.end = cell;
        state.dragSelection.moved = true;
        state.previewCells = buildSelectionPath(state.dragSelection.start, state.dragSelection.end);
        scheduleGridHighlights();
      }
    } else if (state.clickAnchor && cell) {
      state.previewCells = buildSelectionPath(state.clickAnchor, cell);
      scheduleGridHighlights();
    }
  });

  window.addEventListener("pointerup", e => {
    if (!state.dragSelection || e.pointerId !== state.dragSelection.pointerId) return;
    if (!canInteractWithPuzzle()) {
      state.dragSelection = null;
      clearSelection();
      render();
      return;
    }
    const { start, end, moved } = state.dragSelection; state.dragSelection = null;
    if (!moved && e.pointerType !== "touch") return;
    handledGesturePointerId = e.pointerId;
    completeSelection(start, end, moved);
    render();
  });

  // pointercancel fires when the OS interrupts the gesture (e.g. scroll or the
  // window losing focus). Without this, state.dragSelection would stay active and the
  // next interaction would resume the orphaned drag.
  window.addEventListener("pointercancel", e => {
    if (!state.dragSelection || e.pointerId !== state.dragSelection.pointerId) return;
    const wasDragging = state.dragSelection.moved;
    state.dragSelection = null;
    clearSelection();
    // A stray touch shouldn't talk; an interrupted drag should, or the selection just
    // vanishes and the child has no idea the attempt was registered at all.
    if (wasDragging && canInteractWithPuzzle()) {
      state.boardFlash = {
        text: TRANSLATIONS[state.lang].msg_not_found,
        tone: "error",
        expires: Date.now() + 2600,
      };
    }
    render();
  });

  dom.puzzleGrid.addEventListener("focusin", event => {
    const cell = getGridCellFromElement(event.target);
    if (cell) {
      setFocusedCell(cell);
    }
  });

  dom.puzzleGrid.addEventListener("keydown", event => {
    const cell = getGridCellFromElement(event.target);
    // Arrows still move over a timed-out or paused board, so the revealed solution
    // can be explored; only selecting needs a live game.
    if (!cell || !state.puzzle || !state.studentSessionStarted) return;
    state.lastBoardInputMode = "keyboard";
    setFocusedCell(cell);

    const focusMoves = {
      ArrowUp: [-1, 0],
      ArrowDown: [1, 0],
      ArrowLeft: [0, -1],
      ArrowRight: [0, 1],
    };

    if (focusMoves[event.key]) {
      event.preventDefault();
      const [rowDelta, colDelta] = focusMoves[event.key];
      const nextCell = moveFocusedCell(rowDelta, colDelta);
      render();
      focusGridCell(nextCell, { reveal: true });
      return;
    }

    if (!canInteractWithPuzzle()) return;

    if (event.key === "Enter" || event.key === " " || event.key === "Spacebar") {
      event.preventDefault();
      selectCell(cell);
      render();
      focusGridCell(state.focusedCell || cell);
      return;
    }

    if (event.key === "Escape" && state.clickAnchor) {
      event.preventDefault();
      clearSelection();
      render();
      focusGridCell(state.focusedCell || cell);
    }
  });

  document.querySelector(".skip-link").addEventListener("click", event => {
    // The URL fragment can hold the pupil's entire board.
    event.preventDefault();
    const main = document.querySelector("#main-content");
    main.focus({ preventScroll: true });
    main.scrollIntoView({ block: "start", behavior: "instant" });
  });
  dom.langBtns.forEach(btn => btn.addEventListener("click", () => updateLanguage(btn.dataset.lang)));
  dom.themeBtns.forEach(btn => btn.addEventListener("click", () => applyTheme(btn.dataset.theme)));
  applyTheme(state.theme);

  // Resolve high-contrast: an explicit stored choice wins; otherwise follow the
  // OS `prefers-contrast: more` setting (and keep tracking it live until the
  // user makes their own choice via the toggle).
  const contrastQuery = globalThis.matchMedia?.("(prefers-contrast: more)");
  const storedContrast = loadContrastFromStorage();
  applyContrast(storedContrast ?? (contrastQuery?.matches ? "high" : "normal"), { persist: false });
  if (storedContrast === null && contrastQuery?.addEventListener) {
    contrastQuery.addEventListener("change", event => {
      if (loadContrastFromStorage() === null) applyContrast(event.matches ? "high" : "normal", { persist: false });
    });
  }
  dom.contrastToggle?.addEventListener("click", () => {
    applyContrast(document.documentElement.dataset.contrast === "high" ? "normal" : "high");
  });
  // Projector mode. The whole document goes full screen so dialogs stay visible;
  // CSS hides the page header and tabs while the pupil area is showing.
  if (dom.fullscreenToggle && document.fullscreenEnabled) {
    dom.fullscreenToggle.hidden = false;
    dom.fullscreenToggle.addEventListener("click", () => {
      const request = document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen();
      request?.catch?.(() => {});
    });
    document.addEventListener("fullscreenchange", () => {
      dom.fullscreenToggle.setAttribute("aria-pressed", String(Boolean(document.fullscreenElement)));
    });
  }
  dom.wordDefinitionListen?.addEventListener("click", speakActiveDefinition);
  // Chrome fills the voice list asynchronously; asking once starts the load.
  globalThis.speechSynthesis?.getVoices?.();
  globalThis.speechSynthesis?.addEventListener?.("voiceschanged", () => {
    if (state.activeDefinitionWordId) renderWordDefinitionModal();
  });
  dom.presetBtns.forEach(btn => btn.addEventListener("click", () => applyDifficultyPreset(btn.dataset.preset)));
  [dom.difficultyInput, dom.sizeInput, dom.timerInput, dom.hintsInput].forEach(input => {
    input?.addEventListener("change", syncDifficultyPresetState);
  });
  dom.sizeInput?.addEventListener("change", () => teacherController.updateWordsHelper());
  syncDifficultyPresetState();
  dom.teacherPrintSolutionButton?.addEventListener("click", () => printAnswerKey());

  // Persist progress when the page is backgrounded or closed (covers tab close,
  // navigation, and lock-screen on tablets where timer ticks may not fire).
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") {
      saveWorkspace();
      saveStudentProgress();
    } else if (state.timerTimeoutId !== null) {
      // Reconcile immediately on return so a long background gap reflects real
      // elapsed time (and expires) without waiting for the next 1s tick.
      tickTimer();
    }
  });
  window.addEventListener("pagehide", () => { saveWorkspace(); saveStudentProgress(); });
  dom.titleInput.addEventListener("input", () => {
    dom.titleError.hidden = true;
    dom.titleInput.removeAttribute("aria-invalid");
  });
  if (dom.formTemplateInput) {
    dom.formTemplateInput.addEventListener("input", () => {
      syncFormTemplateFeedback();
      onTeacherFormChange();
    });
  }

  function tryLoadPuzzle(param, { formTemplate, interfaceLang, tab = "student", shared = false } = {}) {
    const config = decodePuzzleConfig(param);
    if (!config) return false;
    let puzzle;
    try {
      // Fully validate the letters and every path before changing the current workspace.
      puzzle = restorePuzzleSnapshot(config);
    } catch {
      return false;
    }
    // Reopening the exact worksheet can happen after a quota failure. The pupil's
    // in-memory progress is then newer than the last successful save.
    const savedProgress = state.puzzle && !state.previousGame && matchesSavedPuzzle(param, state.puzzle)
      ? currentProgressRecord() : loadProgressFromStorage();
    updateLanguage(interfaceLang || config.lang, { persist: formTemplate !== undefined });
    state.puzzle = composePuzzle(puzzle);
    state.formTemplate = formTemplate?.trim() ?? config.formTemplate;
    writeTeacherForm({
      sourceLang: config.lang,
      title: config.title,
      words: config.words,
      difficulty: config.difficulty,
      size: SAMPLE_SIZES.has(config.requestedSize) ? config.requestedSize : "auto",
      timer: config.timer,
      hints: config.hints,
      definitionMode: config.definitionMode,
      keepAccents: puzzle.keepAccents,
      formTemplate: state.formTemplate,
    });
    state.generatedForm = readTeacherForm();
    resetPuzzleProgress();
    if (savedProgress && matchesSavedPuzzle(savedProgress.key, state.puzzle)) {
      applyResumeProgress(savedProgress, state);
      announce(getTranslations().msg_progress_resumed);
    } else if (shared && savedProgress) {
      state.previousGame = previousGameSummary(savedProgress);
    }
    sessionController.setTab(tab);
    return true;
  }

  function openWorksheet(sheet) {
    if (!checkWorkspace()) return false;
    state.restoring = true;
    try {
      if (!tryLoadPuzzle(sheet.snapshot, { formTemplate: sheet.formTemplate, interfaceLang: state.lang, tab: "teacher" })) return false;
    } finally {
      state.restoring = false;
    }
    state.keepDraftFromLink = false;
    state.draftNeedsSave = true;
    clearSharedPuzzleUrl();
    saveStudentProgress();
    setStatus(null);
    render();
    dom.teacherReadyCard.focus();
    return true;
  }

  const sharedParam = readSharedPuzzleParam(new URL(window.location.href));
  const queryLang = new URLSearchParams(window.location.search).get("lang");
  const pageLang = SAMPLE_LANGS.includes(queryLang) ? queryLang : window.location.pathname.match(/\/(es|en)\.html$/)?.[1];
  const lastActivity = loadActivity();
  // An explicit shared link opens in the author's language. It leaves this device's
  // interface preference and unfinished teacher draft available for a normal visit.
  state.keepDraftFromLink = sharedParam !== null && tryLoadPuzzle(sharedParam, { shared: true });
  if (state.keepDraftFromLink) {
    // Revisiting the teacher's own link must keep the original form (including
    // example values and word formatting) paired with this exact board.
    if (lastActivity && matchesSavedPuzzle(lastActivity.key, state.puzzle)) {
      state.generatedForm = lastActivity.form;
      state.formTemplate = lastActivity.form.formTemplate.trim();
      writeTeacherForm(lastActivity.form);
    }
  } else {
    // A broken link also restores the local board and its last active tab.
    const draft = loadDraft();
    const interfaceLang = pageLang || loadLangFromStorage(undefined, draft?.lang || lastActivity?.form.lang);
    const restoredPuzzle = tryLoadPuzzle(lastActivity?.key, { formTemplate: lastActivity?.form.formTemplate, interfaceLang });
    if (restoredPuzzle) {
      state.generatedForm = lastActivity.form;
      writeTeacherForm(lastActivity.form);
    } else {
      updateLanguage(interfaceLang);
      teacherController.updateWordsHelper();
    }
    if (!restoredPuzzle || lastActivity?.activeTab === "teacher") {
      sessionController.setTab("teacher");
      if (draft) {
        writeTeacherForm(draft);
        dom.draftStatus.hidden = false;
        dom.draftStatus.textContent = TRANSLATIONS[state.lang].draft_restored;
      }
    } else {
      // A normal visit can reopen the last shared board for the pupil while
      // the teacher has a different unfinished draft. Apply it after the PIN.
      state.deferredTeacherDraft = draft;
    }
    render();
  }
  if (sharedParam !== null && !state.keepDraftFromLink) {
    const errConfig = sharedParam ? decodePuzzleConfig(sharedParam) : null;
    const errLang = errConfig?.lang && TRANSLATIONS[errConfig.lang] ? errConfig.lang : state.lang;
    setStatus(TRANSLATIONS[errLang].msg_link_error, "error");
  }
  state.restoring = false;
  if (state.puzzle) saveStudentProgress();
  refreshDefaultPinWarning();

  // Pasting another shared link for this page can be a same-document navigation.
  // Reload through the normal restoration path instead of keeping the old board.
  window.addEventListener("hashchange", event => {
    const next = readSharedPuzzleParam(new URL(event.newURL));
    if (next !== null && next !== readSharedPuzzleParam(new URL(event.oldURL))) location.reload();
  });

})();
