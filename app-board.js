(function (global, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
    return;
  }
  global.WORD_SEARCH_APP_BOARD = factory();
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const BOARD_FLASH_MS = 2600;
  const WRONG_FLASH_MS = 600;

  function createBoardController({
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
    onWordFound,
    onHintUsed,
  }) {
    const announceFn = typeof announce === "function" ? announce : () => {};
    const onWordFoundFn = typeof onWordFound === "function" ? onWordFound : () => {};
    const onHintUsedFn = typeof onHintUsed === "function" ? onHintUsed : () => {};
    const updateTimerDisplayFn = typeof updateTimerDisplay === "function" ? updateTimerDisplay : () => {};
    let boardFlashTimeoutId = null;
    let wrongFlashTimeoutId = null;
    let gridOverflowObserver = null;
    let launchConfetti = null;
    function buildGridCellLabel(letter, row, col, flags) {
      const t = getTranslations();
      const parts = [
        t.grid_cell_label
          .replace("{letter}", letter)
          .replace("{row}", String(row + 1))
          .replace("{col}", String(col + 1)),
      ];
      if (flags.isAnchor) parts.push(t.grid_cell_anchor);
      if (flags.isPreview && !flags.isAnchor) parts.push(t.grid_cell_preview);
      if (flags.isFound) parts.push(t.grid_cell_found);
      if (flags.isSolution) parts.push(t.grid_cell_solution);
      if (flags.isHint) parts.push(t.grid_cell_hint);
      return parts.join(", ");
    }

    function buildFoundColorMap(trackNewCellsInto) {
      const foundColorMap = new Map();
      state.puzzle.placements.forEach(placement => {
        if (state.foundPlacementIds.has(placement.placementId)) {
          const colorClass = state.foundWordColors.get(placement.wordId) || "wc-0";
          const isNew = trackNewCellsInto && !state.prevFoundPlacementIds.has(placement.placementId);
          const cells = state.foundWordPaths.get(placement.wordId) || placement.cells;
          cells.forEach(cell => {
            const cellKey = `${cell.row}:${cell.col}`;
            foundColorMap.set(cellKey, colorClass);
            if (isNew) trackNewCellsInto.add(cellKey);
          });
        }
      });
      return foundColorMap;
    }

    function buildSolutionCells() {
      const solutionCells = new Set();
      // The teacher's answer key, plus the child's own: an expired board that stays
      // blank teaches nothing, and the board is frozen at that point anyway.
      const expiredUnfinished = state.timerExpired &&
        state.foundWordIds.size < state.puzzle.words.length;
      if (state.mode === "teacher" || expiredUnfinished) {
        state.puzzle.placements.forEach(placement => {
          placement.cells.forEach(cell => solutionCells.add(`${cell.row}:${cell.col}`));
        });
      }
      return solutionCells;
    }

    function getGridDensity(size) {
      if (size >= 15) return "ultra-compact";
      if (size >= 13) return "compact";
      if (size >= 11) return "dense";
      return "standard";
    }

    // The grid only scrolls sideways when it is wider than its frame. Marking that case
    // lets CSS hand horizontal drags back to the selection logic everywhere else.
    function syncGridOverflow() {
      if (!dom.gridContainer || !dom.puzzleGrid) return;
      const overflows = dom.puzzleGrid.scrollWidth > dom.gridContainer.clientWidth + 1;
      dom.gridContainer.classList.toggle("is-scrollable", overflows);
    }

    function watchGridOverflow() {
      syncGridOverflow();
      if (gridOverflowObserver || typeof globalThis.ResizeObserver !== "function") return;
      if (!dom.gridContainer) return;
      gridOverflowObserver = new globalThis.ResizeObserver(() => syncGridOverflow());
      gridOverflowObserver.observe(dom.gridContainer);
    }

    function initGrid() {
      if (!state.puzzle) return;
      const size = state.puzzle.actualSize;
      const density = getGridDensity(size);
      dom.puzzleGrid.innerHTML = "";
      dom.puzzleGrid.style.gridTemplateColumns = `repeat(${size}, 1fr)`;
      // CSS derives the width floor from the live --cell-gap so every interactive
      // cell stays at least 24 × 24 CSS px without over-reserving on dense boards.
      dom.puzzleGrid.style.setProperty("--grid-size", String(size));
      // The layout reads it too, so the board column can widen to fit the biggest boards.
      dom.puzzleGrid.closest(".puzzle-layout")?.style.setProperty("--grid-size", String(size));
      dom.puzzleGrid.dataset.gridSize = String(size);
      dom.puzzleGrid.dataset.gridDensity = density;
      if (dom.gridContainer) {
        dom.gridContainer.dataset.gridSize = String(size);
        dom.gridContainer.dataset.gridDensity = density;
      }
      dom.gridCells = new Array(size * size);
      const fragment = document.createDocumentFragment();
      state.puzzle.grid.forEach((row, rowIndex) => {
        // role="row" wrapper keeps the ARIA grid structure valid (grid → row →
        // gridcell); display:contents leaves the flat CSS grid layout untouched.
        const rowEl = document.createElement("div");
        rowEl.setAttribute("role", "row");
        rowEl.style.display = "contents";
        row.forEach((letter, colIndex) => {
          const button = document.createElement("button");
          button.type = "button";
          button.className = "grid-cell";
          button.setAttribute("role", "gridcell");
          button.textContent = letter;
          button.dataset.row = rowIndex;
          button.dataset.col = colIndex;
          button.tabIndex = -1;
          rowEl.appendChild(button);
          dom.gridCells[rowIndex * size + colIndex] = button;
        });
        fragment.appendChild(rowEl);
      });
      dom.puzzleGrid.appendChild(fragment);
      watchGridOverflow();
    }

    function initWordList() {
      if (!state.puzzle) return;
      dom.wordList.innerHTML = "";
      dom.wordList.classList.toggle("is-definitions", Boolean(state.puzzle.definitionMode));
      dom.wordListItems = new Map();
      const svgCheck = `<svg width="16" height="16" fill="none" stroke="currentColor" stroke-width="3" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M5 13l4 4L19 7"/></svg>`;
      state.puzzle.words.forEach(word => {
        const item = document.createElement("li");
        item.className = "word-item";
        const isDefinable = Boolean(getDefinitionTextForWordId(word.id));
        item.dataset.definable = String(isDefinable);
        const textElement = document.createElement(isDefinable ? "button" : "span");
        const label = document.createElement("span");
        label.className = "word-entry-text";
        label.textContent = wordListText(word, state.puzzle.definitionMode);
        textElement.appendChild(label);
        // The check and the strike are visual only; this names the found state.
        const foundLabel = document.createElement("span");
        foundLabel.className = "visually-hidden word-found-label";
        textElement.appendChild(foundLabel);
        const checkSpan = document.createElement("span");
        checkSpan.className = "check-icon";
        checkSpan.innerHTML = svgCheck;
        if (isDefinable) {
          item.classList.add("is-definable");
          textElement.type = "button";
          textElement.className = "word-definition-button";
          textElement.setAttribute("aria-haspopup", "dialog");
          if (!state.puzzle.definitionMode) textElement.setAttribute("aria-describedby", "word-definitions-help");
          textElement.insertAdjacentHTML("beforeend", '<svg class="ui-icon definition-icon" aria-hidden="true"><use href="#icon-book"></use></svg>');
          textElement.addEventListener("click", () => openWordDefinition(word.id));
        }
        item.appendChild(textElement);
        (isDefinable ? textElement : item).appendChild(checkSpan);
        dom.wordList.appendChild(item);
        dom.wordListItems.set(word.id, item);
      });
    }

    function updateHintButton() {
      if (!dom.hintButton || !state.puzzle) {
        if (dom.hintButton) dom.hintButton.hidden = true;
        return;
      }
      const allowed = state.puzzle.hintsAllowed;
      if (allowed === 0 || state.mode === "teacher" || !state.studentSessionStarted || state.timerExpired || state.finishedEarly || state.foundWordIds.size === state.puzzle.words.length) {
        dom.hintButton.hidden = true;
        return;
      }
      dom.hintButton.hidden = false;
      const t = getTranslations();
      const setHintText = (count) => {
        const visibleText = t.btn_hint.replace("{n}", count);
        const label = dom.hintButton.querySelector(".button-label");
        if (label) label.textContent = visibleText;
        else dom.hintButton.textContent = visibleText;
        dom.hintButton.setAttribute("aria-label", visibleText);
      };
      if (allowed === -1) {
        const visibleText = t.hints_label;
        const label = dom.hintButton.querySelector(".button-label");
        if (label) label.textContent = visibleText;
        else dom.hintButton.textContent = visibleText;
        dom.hintButton.setAttribute("aria-label", visibleText);
        dom.hintButton.disabled = !canInteractWithPuzzle();
      } else {
        setHintText(state.hintsRemaining);
        const canRepeat = state.puzzle.words.some(word => !state.foundWordIds.has(word.id) && state.hintStages[word.id]);
        dom.hintButton.disabled = !canInteractWithPuzzle() || (state.hintsRemaining <= 0 && !canRepeat);
      }
    }

    function useHint(wordId, level = 1) {
      if (!canInteractWithPuzzle() || state.puzzle.hintsAllowed === 0) return false;
      const placement = state.puzzle.placements.find(item => item.wordId === wordId && !state.foundWordIds.has(wordId));
      if (!placement || (level !== 1 && level !== 2)) return false;
      const previousLevel = state.hintStages[wordId] || 0;
      if (level === 2 && previousLevel < 1) return false;
      const newHelp = level > previousLevel;
      if (newHelp && state.puzzle.hintsAllowed !== -1 && state.hintsRemaining <= 0) return false;
      state.boardDefinitionWordId = null;
      state.selectedHintWordId = wordId;
      state.hintStages[wordId] = Math.max(previousLevel, level);
      state.hintCell = placement.cells[0];
      state.hintDirectionCell = level === 2 ? placement.cells[1] : null;
      if (newHelp && state.puzzle.hintsAllowed !== -1) {
        state.hintsRemaining = Math.max(0, state.hintsRemaining - 1);
      }
      updateHintButton();
      flashBoard(hintMessage(placement, level), "success");
      onHintUsedFn();
      render();
      return true;
    }

    function hintMessage(placement, level) {
      const t = getTranslations();
      const first = placement.cells[0];
      const next = placement.cells[1];
      const directionKeys = {
        "0,1": "right", "0,-1": "left", "1,0": "down", "-1,0": "up",
        "1,1": "down_right", "1,-1": "down_left", "-1,1": "up_right", "-1,-1": "up_left",
      };
      const direction = t[`hint_direction_${directionKeys[`${next.row - first.row},${next.col - first.col}`]}`];
      if (state.puzzle.definitionMode) {
        return (level === 2 ? t.hint_clue_direction : t.hint_clue_start)
          .replace("{row}", first.row + 1).replace("{col}", first.col + 1).replace("{direction}", direction);
      }
      return (level === 2 ? t.hint_direction_message : t.hint_start_message)
        .replace("{word}", placement.display).replace("{row}", first.row + 1).replace("{col}", first.col + 1)
        .replace("{direction}", direction);
    }

    function renderActiveHint() {
      if (!dom.activeHint) return;
      const placement = state.hintCell && state.puzzle?.placements.find(item => item.wordId === state.selectedHintWordId);
      dom.activeHint.hidden = !placement || !canInteractWithPuzzle() || state.foundWordIds.has(placement.wordId);
      if (dom.activeHint.hidden) return;
      const level = state.hintDirectionCell ? 2 : 1;
      const t = getTranslations();
      const clue = state.puzzle.definitionMode ? `${getDefinitionTextForWordId(placement.wordId)} · ` : "";
      dom.activeHintClue.lang = state.puzzle.sourceLang || state.lang;
      if (dom.activeHintClue.textContent !== clue) dom.activeHintClue.textContent = clue;
      const instruction = hintMessage(placement, level);
      if (dom.activeHintInstruction.textContent !== instruction) dom.activeHintInstruction.textContent = instruction;
      const canSpend = state.puzzle.hintsAllowed === -1 || state.hintsRemaining > 0;
      dom.activeHintDirection.hidden = level === 2;
      dom.activeHintDirection.disabled = !canSpend && state.hintStages[placement.wordId] < 2;
      dom.activeHintCost.hidden = level === 2 || state.hintStages[placement.wordId] >= 2;
      dom.activeHintCost.textContent = state.puzzle.hintsAllowed === -1 ? t.hint_unlimited_note
        : canSpend ? t.hint_direction_cost : t.hint_no_more;
    }

    // Single source of truth for a cell's class string. render() sets isFoundNew;
    // renderGridHighlights (the RAF drag path) leaves it false.
    function cellClassName({ isFound, wordColor, isFoundNew, isPreview, isAnchor, isSolution, isWrong, isHint }) {
      return "grid-cell" +
        (isFound ? ` is-found ${wordColor}` : "") +
        (isFoundNew ? " is-found-new" : "") +
        (isPreview ? " is-preview" : "") +
        (isAnchor ? " is-anchor" : "") +
        (isSolution ? " is-solution" : "") +
        (isWrong ? " is-wrong" : "") +
        (isHint ? " is-hint" : "");
    }

    function buildWrongCellSet() {
      return new Set((state.wrongCells || []).map(cell => `${cell.row}:${cell.col}`));
    }

    // Transient cell marks have to be rendered state: both render paths rewrite every
    // className, so a class poked on with classList.add is wiped by the next render.
    function isHintCell(rowIndex, colIndex) {
      return [state.hintCell, state.hintDirectionCell].some(cell => cell && cell.row === rowIndex && cell.col === colIndex);
    }

    function renderGridHighlights() {
      if (!state.puzzle || !dom.gridCells) return;
      const foundColorMap = buildFoundColorMap();
      const previewSet = new Set(state.previewCells.map(cell => `${cell.row}:${cell.col}`));
      const solutionCells = buildSolutionCells();
      const wrongSet = buildWrongCellSet();
      const size = state.puzzle.actualSize;

      for (let rowIndex = 0; rowIndex < size; rowIndex++) {
        for (let colIndex = 0; colIndex < size; colIndex++) {
          const key = `${rowIndex}:${colIndex}`;
          const wordColor = foundColorMap.get(key) || "";
          const isAnchor = Boolean(state.clickAnchor && state.clickAnchor.row === rowIndex && state.clickAnchor.col === colIndex);
          const isPreview = previewSet.has(key);
          const isFound = foundColorMap.has(key);
          const isSolution = solutionCells.has(key);
          const nextClass = cellClassName({
            isFound, wordColor, isPreview, isAnchor, isSolution,
            isWrong: wrongSet.has(key),
            isHint: isHintCell(rowIndex, colIndex),
          });
          const cell = dom.gridCells[rowIndex * size + colIndex];
          if (cell.className !== nextClass) cell.className = nextClass;
        }
      }
    }

    function celebrate() {
      if (prefersReducedMotion()) return;
      if (typeof globalThis.confetti !== "function") return;
      if (!launchConfetti) {
        launchConfetti = dom.celebrationCanvas && typeof globalThis.confetti.create === "function"
          ? globalThis.confetti.create(dom.celebrationCanvas, { resize: true, useWorker: false })
          : globalThis.confetti;
      }

      state.celebrationsInSession = (state.celebrationsInSession || 0) + 1;
      const intensity = state.celebrationsInSession === 1 ? 1 : 0.6;
      const scale = count => Math.max(6, Math.round(count * intensity));

      const baseOptions = {
        colors: ["#ff6b00", "#d47a3b", "#0d9488", "#3b82f6", "#8b5cf6", "#facc15"],
        disableForReducedMotion: true,
        ticks: 220,
        gravity: 0.95,
        decay: 0.92,
        startVelocity: 32,
        scalar: 0.95,
        shapes: ["circle", "square"],
        zIndex: 1600,
      };

      launchConfetti({
        ...baseOptions,
        particleCount: scale(52),
        angle: 60,
        spread: 70,
        drift: 0.18,
        origin: { x: 0.18, y: 0.72 },
      });

      window.setTimeout(() => {
        launchConfetti({
          ...baseOptions,
          particleCount: scale(52),
          angle: 120,
          spread: 70,
          drift: -0.18,
          origin: { x: 0.82, y: 0.72 },
        });
      }, 120);

      window.setTimeout(() => {
        launchConfetti({
          ...baseOptions,
          particleCount: scale(28),
          angle: 90,
          spread: 110,
          startVelocity: 24,
          scalar: 0.78,
          drift: 0,
          origin: { x: 0.5, y: 0.54 },
        });
      }, 240);
    }

    // Transient message on the board itself. render() rewrites #board-status on every
    // pass, so the message has to live in state to survive the render that follows a
    // selection; it also keeps the teacher panel from being the only place feedback goes.
    function flashBoard(text, tone, duration = BOARD_FLASH_MS) {
      if (!text) return;
      state.boardFlash = { text, tone, expires: Date.now() + duration };
      clearTimeout(boardFlashTimeoutId);
      boardFlashTimeoutId = setTimeout(() => {
        state.boardFlash = null;
        render();
      }, duration);
      announceFn(text);
    }

    function flashWrongCells(path) {
      state.wrongCells = path && path.length ? path : [];
      clearTimeout(wrongFlashTimeoutId);
      if (!state.wrongCells.length) return;
      wrongFlashTimeoutId = setTimeout(() => {
        state.wrongCells = [];
        render();
      }, WRONG_FLASH_MS);
    }

    function rejectSelection(messageKey, path) {
      flashBoard(getTranslations()[messageKey], "error");
      flashWrongCells(path);
      return false;
    }

    function checkMatch(path) {
      // A single cell is not an attempt (tap-then-tap-the-same-cell just clears).
      if (path && path.length === 1) return false;
      // buildSelectionPath returns [] when the two cells are not on one straight line.
      if (!path || !path.length) return rejectSelection("msg_not_straight", path);

      const letters = path.map(cell => state.puzzle.grid[cell.row]?.[cell.col]).join("");
      const reversed = [...letters].reverse().join("");
      const matches = [letters, reversed].map(id => state.puzzle.words.find(word => word.id === id)).filter(Boolean);
      if (!matches.length) return rejectSelection("msg_not_found", path);
      const word = matches.find(candidate => !state.foundWordIds.has(candidate.id));
      if (!word) {
        return rejectSelection("msg_already_found", path);
      }
      const placement = state.puzzle.placements.find(candidate => candidate.wordId === word.id);

      flashWrongCells(null);
      state.foundPlacementIds.add(placement.placementId);
      state.foundWordIds.add(placement.wordId);
      // Freeze the result at the last match, before it is saved or displayed.
      if (state.foundWordIds.size === state.puzzle.words.length) stopTimer();
      if (state.boardDefinitionWordId === word.id) state.boardDefinitionWordId = null;
      if (state.selectedHintWordId === placement.wordId) {
        state.hintCell = null;
        state.hintDirectionCell = null;
      }
      state.foundWordPaths.set(placement.wordId, path.map(cell => ({ ...cell })));
      if (!state.foundWordColors.has(placement.wordId)) {
        state.foundWordColors.set(placement.wordId, `wc-${state.foundWordColors.size % 5}`);
      }
      const foundMsg = getTranslations().msg_found.replace("{word}", placement.display);
      flashBoard(foundMsg, "success");
      onWordFoundFn();
      return true;
    }

    let missingListPuzzle = null;
    function renderMissingWords(words) {
      if (missingListPuzzle === state.puzzle) return;
      missingListPuzzle = state.puzzle;
      dom.completionMissingWords.replaceChildren(...words.map(word => {
        const item = document.createElement("li");
        const button = document.createElement("button");
        button.type = "button";
        button.className = "ghost-button";
        button.dataset.wordId = word.id;
        button.textContent = word.display;
        button.lang = state.puzzle.sourceLang || state.lang;
        button.setAttribute("aria-haspopup", "dialog");
        item.appendChild(button);
        return item;
      }));
    }

    function render() {
      document.body.dataset.mode = state.mode;
      document.body.dataset.tab = state.activeTab;
      dom.studentActions.hidden = !state.puzzle;
      if (dom.studentGamebar) dom.studentGamebar.hidden = !state.puzzle;
      updateTeacherReadyCard();
      renderActiveHint();
      const definition = state.boardDefinitionWordId && canInteractWithPuzzle()
        ? getDefinitionTextForWordId(state.boardDefinitionWordId) : "";
      dom.gridDefinition.hidden = !definition;
      if (dom.gridDefinition.textContent !== definition) dom.gridDefinition.textContent = definition;
      if (definition) dom.gridDefinition.lang = state.puzzle.sourceLang || state.lang;

      if (!state.puzzle) {
        if (dom.timerDisplay) dom.timerDisplay.hidden = true;
        if (dom.teacherReadyCard) dom.teacherReadyCard.hidden = true;
        if (dom.completionMessage) dom.completionMessage.hidden = true;
        if (dom.gridContainer) dom.gridContainer.classList.remove("is-complete");
        if (dom.gridContainer) {
          delete dom.gridContainer.dataset.gridSize;
          delete dom.gridContainer.dataset.gridDensity;
        }
        delete dom.puzzleGrid.dataset.gridSize;
        delete dom.puzzleGrid.dataset.gridDensity;
        if (dom.boardStatus) {
          dom.boardStatus.textContent = "";
          dom.boardStatus.className = "board-status";
        }
        syncStudentStartOverlay();
        return;
      }

      const t = getTranslations();
      dom.solutionToggleButton.textContent =
        state.mode === "teacher" ? t.btn_hide_solution : t.btn_show_solution;
      dom.solutionToggleButton.classList.toggle("is-active", state.mode === "teacher");
      dom.puzzleGrid.setAttribute("aria-readonly", String(state.mode === "teacher" || state.finishedEarly));
      if (state.mode === "teacher" && dom.teacherTools) dom.teacherTools.open = true;
      const directions = t[`directions_${state.puzzle.directionLevel || state.puzzle.difficulty}`];
      const inputHelp = t[`board_instructions_${state.lastBoardInputMode}`] || t.board_instructions;
      dom.boardInstructions.textContent = `${directions} ${inputHelp}`;
      dom.printInstructions.textContent = `${state.puzzle.definitionMode ? t.print_definitions : t.print_instructions} ${directions}`;
      dom.boardTitle.textContent = state.puzzle.title;
      dom.progressText.textContent = `${state.foundWordIds.size} / ${state.puzzle.words.length}`;
      if (dom.progressBar) {
        dom.progressBar.max = state.puzzle.words.length;
        dom.progressBar.value = state.foundWordIds.size;
      }
      dom.wordBankCount.textContent = state.puzzle.words.length;
      dom.wordBankLabel.textContent = state.puzzle.definitionMode ? t.definition_bank_title : t.word_bank_title;
      if (dom.wordDefinitionsHelp) {
        dom.wordDefinitionsHelp.hidden = state.puzzle.definitionMode || !state.puzzle.words.some(word => getDefinitionTextForWordId(word.id));
      }
      if (dom.timerDisplay) {
        const showTimer = state.puzzle.timerDuration > 0 && (state.studentSessionStarted || state.timerExpired);
        dom.timerDisplay.hidden = !showTimer;
        if (showTimer) {
          updateTimerDisplayFn();
        } else {
          dom.timerDisplay.textContent = "00:00";
          dom.timerDisplay.classList.remove("is-warning", "is-expired");
        }
      }

      syncStudentStartOverlay();

      const newlyFoundCells = new Set();
      const foundColorMap = buildFoundColorMap(newlyFoundCells);
      state.prevFoundPlacementIds = new Set(state.foundPlacementIds);

      if (!dom.wordListItems) initWordList();
      const contentLang = state.puzzle.sourceLang || state.lang;
      dom.boardTitle.lang = contentLang;
      state.puzzle.words.forEach(word => {
        const solved = state.foundWordIds.has(word.id);
        const colorClass = solved ? (state.foundWordColors.get(word.id) || "wc-0") : "";
        const item = dom.wordListItems.get(word.id);
        if (item) {
          if (state.puzzle.definitionMode) {
            const label = item.querySelector(".word-entry-text");
            const text = wordListText(word, true, solved || state.finishedEarly || state.mode === "teacher");
            if (label.textContent !== text) label.textContent = text;
          }
          item.firstElementChild.lang = contentLang;
          item.querySelector(".word-found-label").lang = state.lang;
          item.className = "word-item" +
            (item.dataset.definable === "true" ? " is-definable" : "") +
            (solved ? ` is-found ${colorClass}` : "");
          item.querySelector(".word-found-label").textContent = solved ? `, ${t.grid_cell_found}` : "";
        }
      });
      if (state.activeDefinitionWordId) renderWordDefinitionModal();

      if (!dom.gridCells) initGrid();
      dom.puzzleGrid.setAttribute("aria-label", t.grid_label);
      if (!state.focusedCell || state.focusedCell.row >= state.puzzle.actualSize || state.focusedCell.col >= state.puzzle.actualSize) {
        state.focusedCell = { row: 0, col: 0 };
      }

      const solutionCells = buildSolutionCells();
      const previewSet = new Set(state.previewCells.map(cell => `${cell.row}:${cell.col}`));
      const wrongSet = buildWrongCellSet();
      const gridSize = state.puzzle.actualSize;
      state.puzzle.grid.forEach((row, rowIndex) => {
        row.forEach((letter, colIndex) => {
          const key = `${rowIndex}:${colIndex}`;
          const wordColor = foundColorMap.get(key) || "";
          const isAnchor = Boolean(state.clickAnchor && state.clickAnchor.row === rowIndex && state.clickAnchor.col === colIndex);
          const isPreview = previewSet.has(key);
          const isFound = foundColorMap.has(key);
          const isSolution = solutionCells.has(key);
          const button = dom.gridCells[rowIndex * gridSize + colIndex];
          button.className = cellClassName({
            isFound, wordColor, isFoundNew: newlyFoundCells.has(key), isPreview, isAnchor, isSolution,
            isWrong: wrongSet.has(key),
            isHint: isHintCell(rowIndex, colIndex),
          });
          button.tabIndex = sameCell(state.focusedCell, { row: rowIndex, col: colIndex }) ? 0 : -1;
          button.setAttribute("aria-label", buildGridCellLabel(letter, rowIndex, colIndex, { isAnchor, isPreview, isFound, isSolution, isHint: isHintCell(rowIndex, colIndex) }));
        });
      });

      const isComplete = state.foundWordIds.size === state.puzzle.words.length;
      const isExpiredUnfinished = state.timerExpired && !isComplete;
      const hasResult = isComplete || isExpiredUnfinished || state.finishedEarly;
      // "View the puzzle" lifts the card so pupils can study the found words or the
      // revealed solution; "Restart game" stays beside the board.
      const showCompletionCard = hasResult && !state.completionDismissed;
      dom.finishTodayButton.hidden = hasResult || state.mode !== "student" || !state.studentSessionStarted;
      const partial = isExpiredUnfinished || state.finishedEarly;
      const reviewWords = hasResult ? getReviewWords() : [];
      dom.completionMissing.hidden = !partial;
      if (partial) {
        renderMissingWords(reviewWords);
      } else {
        missingListPuzzle = null;
        dom.completionMissing.open = false;
      }
      const formParsed = state.formTemplate ? parseResultForm(state.formTemplate) : null;
      // A pupil who runs out of time can still send a partial result (e.g. 2/3).
      const hasSendResults = Boolean(showCompletionCard && formParsed);
      if (dom.gridContainer) dom.gridContainer.classList.toggle("is-complete", isComplete);
      if (dom.gridContainer) dom.gridContainer.classList.toggle("is-expired", isExpiredUnfinished);
      dom.completionMessage.hidden = !showCompletionCard;
      if (dom.completionMessageTitle) {
        dom.completionMessageTitle.textContent = state.finishedEarly ? t.finish_done : isExpiredUnfinished ? t.completion_msg_expired : t.completion_msg;
      }
      if (dom.completionNote) {
        dom.completionNote.textContent = isExpiredUnfinished ? t.completion_note_expired : t.completion_note;
        dom.completionNote.hidden = hasSendResults || state.finishedEarly;
      }
      if (dom.sendResultsButton) dom.sendResultsButton.hidden = !hasSendResults;
      const feedback = hasSendResults && state.resultFeedback ? t[state.resultFeedback] : "";
      dom.resultFeedback.hidden = !feedback;
      if (dom.resultFeedback.textContent !== feedback) dom.resultFeedback.textContent = feedback;
      dom.resultFormLink.hidden = !hasSendResults || !state.resultFormUrl;
      if (dom.resultFormLink.hidden) dom.resultFormLink.removeAttribute("href");
      else dom.resultFormLink.href = state.resultFormUrl;
      if (dom.completionTime) {
        if (isComplete) {
          dom.completionTime.textContent = t.completion_time.replace("{time}", formatSecondsAsClock(playElapsedSeconds()));
          dom.completionTime.hidden = false;
        } else if (isExpiredUnfinished || state.finishedEarly) {
          dom.completionTime.textContent = t.completion_score
            .replace("{found}", state.foundWordIds.size)
            .replace("{total}", state.puzzle.words.length);
          dom.completionTime.hidden = false;
        } else {
          dom.completionTime.hidden = true;
        }
      }
      if (dom.playAgainButton) dom.playAgainButton.hidden = !showCompletionCard;
      const canReview = showCompletionCard && reviewWords.length > 0;
      dom.reviewWordsButton.hidden = !canReview;
      dom.reviewWordsButton.textContent = partial ? formatCount(t, "review_pending", reviewWords.length) : t.review_words;
      if (dom.completionReviewNote) {
        dom.completionReviewNote.hidden = !canReview;
        if (canReview) dom.completionReviewNote.textContent = partial ? t.review_missed_invitation : t.review_invitation;
      }
      if (dom.viewBoardButton) dom.viewBoardButton.hidden = !showCompletionCard;
      if (dom.viewResultButton) dom.viewResultButton.hidden = !(hasResult && state.completionDismissed);
      if (dom.pauseButton) {
        const showPause = Boolean(
          state.puzzle.timerDuration > 0 &&
          state.mode === "student" &&
          state.studentSessionStarted &&
          !hasResult
        );
        dom.pauseButton.hidden = !showPause;
        const pauseLabel = dom.pauseButton.querySelector(".button-label");
        if (pauseLabel) pauseLabel.textContent = state.timerPaused ? t.btn_resume : t.btn_pause;
        else dom.pauseButton.textContent = state.timerPaused ? t.btn_resume : t.btn_pause;
        dom.pauseButton.querySelector("use")?.setAttribute("href", state.timerPaused ? "#icon-play" : "#icon-pause");
        dom.pauseButton.setAttribute("aria-pressed", String(Boolean(state.timerPaused)));
      }
      if (dom.gridContainer) dom.gridContainer.classList.toggle("is-paused", state.mode === "student" && state.timerPaused);
      if (dom.boardStatus && state.mode === "teacher") {
        dom.boardStatus.textContent = t.board_status_solution;
        dom.boardStatus.className = "board-status";
      } else if (dom.boardStatus && state.finishedEarly) {
        dom.boardStatus.textContent = t.finish_done;
        dom.boardStatus.className = "board-status";
      } else if (dom.boardStatus && state.boardFlash && Date.now() < state.boardFlash.expires) {
        dom.boardStatus.textContent = state.boardFlash.text;
        dom.boardStatus.className = `board-status is-${state.boardFlash.tone}`;
      } else if (dom.boardStatus) {
        const statusKey = state.timerExpired
          ? "expired"
          : isComplete
            ? "complete"
            : state.timerPaused
              ? "paused"
              : !state.studentSessionStarted
                ? "pending"
                : state.foundWordIds.size > 0
                  ? "progress"
                  : "start";
        const boardStatusText = state.resumeAvailable ? t.student_resume_title : statusKey === "progress"
          ? t.board_status_progress
            .replace("{found}", state.foundWordIds.size)
            .replace("{total}", state.puzzle.words.length)
          : statusKey === "start" && state.puzzle.definitionMode ? t.definition_instructions : t[`board_status_${statusKey}`];
        // "start" is the neutral prompt — it carries no tone class.
        const boardStatusTone = statusKey === "start" ? "" : statusKey;
        dom.boardStatus.textContent = boardStatusText;
        dom.boardStatus.className = "board-status" + (boardStatusTone ? ` is-${boardStatusTone}` : "");
      }

      if (isComplete && !state.celebrated) {
        celebrate();
        revealCompletionMessage();
        announceFn(t.completion_msg);
        state.celebrated = true;
      }

      updateHintButton();
      if (dom.studentGamebar) {
        dom.studentGamebar.hidden = [dom.timerDisplay, dom.pauseButton, dom.hintButton].every(control => !control || control.hidden);
      }
      if (dom.shareButton) dom.shareButton.disabled = !state.puzzle;
    }

    function resetFeedback() {
      clearTimeout(boardFlashTimeoutId);
      clearTimeout(wrongFlashTimeoutId);
    }

    return Object.freeze({
      checkMatch,
      render,
      renderGridHighlights,
      updateHintButton,
      useHint,
      resetFeedback,
    });
  }

  return Object.freeze({
    createBoardController,
  });
});
