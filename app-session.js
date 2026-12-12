(function (global, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
    return;
  }
  global.WORD_SEARCH_APP_SESSION = factory();
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  function createSessionController({
    dom,
    state,
    getTranslations,
    openModal,
    closeModal,
    trapModalFocus,
    parseResultForm,
    buildFormSubmitUrl,
    saveTeacherPin,
    refreshDefaultPinWarning,
    shouldShowStudentStartOverlay,
    focusStudentStartButton,
    focusGridCell,
    setFocusedCell,
    suspendPlayForTeacher,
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
    confirmSharedStart,
    formatSecondsAsClock,
    formatCount,
    playElapsedSeconds,
    canOpenStudent = () => true,
    onSessionChange = () => {},
  }) {
    function isTrivialPin(pin) {
      if (/^(\d)\1+$/.test(pin)) return true;
      const ascending = "0123456789";
      const descending = "9876543210";
      if (ascending.includes(pin) || descending.includes(pin)) return true;
      return false;
    }

    async function startStudentSession() {
      if (!state.puzzle || state.studentSessionStarted) return;
      if (state.previousGame && !(await confirmSharedStart())) return;
      const resuming = state.resumeAvailable;
      state.studentSessionStarted = true;
      state.resumeAvailable = false;
      clearSelection();
      // Untimed boards start too: startTimer also runs the play-time stopwatch.
      if (!state.timerExpired && !state.finishedEarly && state.foundWordIds?.size !== state.puzzle.words?.length) {
        startTimer(resuming ? state.timerSecondsLeft : (state.timerSecondsLeft || state.puzzle.timerDuration));
      }
      render();
      onSessionChange();
      if (dom.completionMessage && !dom.completionMessage.hidden) focusResult();
      else focusGridCell(setFocusedCell(state.focusedCell || { row: 0, col: 0 }));
    }

    function setTab(tab) {
      if (tab === "student" && !canOpenStudent()) return;
      closeWordDefinitionModal({ restoreFocus: false });
      const enteringStudent = tab === "student" && state.activeTab !== tab;
      // The teacher opens the pupil area from low in a long panel; keeping that scroll
      // started pupils half a page down, with the title and timer out of view.
      if (enteringStudent) globalThis.scrollTo?.(0, 0);
      state.activeTab = tab;
      document.body.dataset.tab = tab;
      dom.tabTeacher.classList.toggle("is-active", tab === "teacher");
      dom.tabTeacher.setAttribute("aria-selected", String(tab === "teacher"));
      dom.tabTeacher.tabIndex = tab === "teacher" ? 0 : -1;
      dom.tabStudent.classList.toggle("is-active", tab === "student");
      dom.tabStudent.setAttribute("aria-selected", String(tab === "student"));
      dom.tabStudent.tabIndex = tab === "student" ? 0 : -1;
      dom.sectionTeacher.hidden = tab !== "teacher";
      dom.sectionStudent.hidden = tab !== "student";
      onSessionChange();

      if (tab !== "student") {
        return;
      }

      state.mode = "student";
      if (dom.teacherTools) dom.teacherTools.open = false;
      resumeStudentClock();
      render();
      updateHintButton();

      if (shouldShowStudentStartOverlay()) {
        focusStudentStartButton();
      } else if (enteringStudent && state.studentSessionStarted) {
        if (dom.completionMessage && !dom.completionMessage.hidden) focusResult();
        else if (state.timerPaused) dom.pauseButton?.focus();
        else focusGridCell(state.focusedCell, { reveal: true });
      }
    }

    function resumeStudentClock() {
      if (
        state.puzzle &&
        state.studentSessionStarted &&
        state.foundWordIds.size !== state.puzzle.words.length &&
        !state.timerExpired &&
        !state.finishedEarly &&
        !state.timerPaused &&
        state.playStartedAt === null
      ) {
        startTimer(state.timerSecondsLeft);
      }
    }

    function focusResult({ returning = false, preventScroll = false } = {}) {
      // Another Enter after a selection must never replay or submit a game.
      const focusSend = !state.finishedEarly && (returning || state.lastBoardInputMode !== "keyboard") && !dom.sendResultsButton.hidden;
      (focusSend ? dom.sendResultsButton : dom.completionMessage).focus({ preventScroll });
    }

    // The name is only ever needed to submit results, so it is asked for at that
    // moment. Asking on arrival put a two-field form in front of a six-year-old and,
    // because the form refuses an empty name, left them with no way out of the modal.
    function openStudentNameModal(callback) {
      if (!dom.studentNameModal) return;
      state.nameCallback = callback || null;
      const t = getTranslations();
      if (dom.studentNomInput) dom.studentNomInput.placeholder = t.name_nom_placeholder;
      if (dom.studentCognomsInput) dom.studentCognomsInput.placeholder = t.name_cognoms_placeholder;
      openModal(dom.studentNameModal, dom.studentNomInput);
    }

    function dismissStudentNameModal() {
      closeModal(dom.studentNameModal);
      state.nameCallback = null;
    }

    function openPinModal(callback) {
      state.pinCallback = callback;
      if (dom.pinInput) dom.pinInput.value = "";
      if (dom.pinError) dom.pinError.style.display = "none";
      openModal(dom.pinModal, dom.pinInput);
    }

    function dismissPinModal() {
      closeModal(dom.pinModal);
      state.pinCallback = null;
    }

    function bindEvents() {
      dom.solutionToggleButton.addEventListener("click", () => {
        if (!state.puzzle) {
          return;
        }

        if (state.mode === "teacher") {
          state.mode = "student";
          resumeStudentClock();
          render();
          return;
        }

        openPinModal(() => {
          suspendPlayForTeacher();
          state.mode = "teacher";
          render();
          onSessionChange();
        });
      });

      dom.studentStartButton?.addEventListener("click", () => startStudentSession());

      // resetPuzzleProgress() already restores hintsRemaining from the puzzle.
      const restartPuzzle = () => {
        resetPuzzleProgress();
        render();
        onSessionChange();
        if (shouldShowStudentStartOverlay()) focusStudentStartButton();
      };

      dom.newStudentButton?.addEventListener("click", () => {
        resetPuzzleProgress();
        startStudentSession();
      });

      dom.resetProgressButton.addEventListener("click", async () => {
        const ok = await confirmDialog({ message: getTranslations().msg_confirm_reset });
        if (!ok) return;
        restartPuzzle();
      });

      if (dom.playAgainButton) {
        dom.playAgainButton.addEventListener("click", restartPuzzle);
      }

      dom.viewBoardButton?.addEventListener("click", () => {
        state.completionDismissed = true;
        render();
        (dom.puzzleGrid?.querySelector('[tabindex="0"]') || dom.puzzleGrid?.querySelector("[role=gridcell]"))?.focus();
      });

      // "View the puzzle" hides "Send results" with the card, so the way back must stay.
      dom.viewResultButton?.addEventListener("click", () => {
        state.completionDismissed = false;
        render();
        focusResult({ returning: true });
      });

      dom.printButton.addEventListener("click", () => printCurrentPuzzle());
      // The answer key shows every word, so it is locked like "Show solution".
      dom.printSolutionButton?.addEventListener("click", () => {
        if (state.mode === "teacher") printAnswerKey();
        else openPinModal(() => printAnswerKey());
      });
      dom.tabTeacher.addEventListener("click", () => {
        if (state.activeTab === "teacher") return;
        openPinModal(() => {
          suspendPlayForTeacher();
          setTab("teacher");
        });
      });
      dom.tabStudent.addEventListener("click", () => setTab("student"));

      const tabs = [dom.tabTeacher, dom.tabStudent];
      tabs.forEach((tab, index) => {
        tab.addEventListener("keydown", event => {
          let nextIndex = null;
          if (event.key === "ArrowRight") nextIndex = (index + 1) % tabs.length;
          if (event.key === "ArrowLeft") nextIndex = (index - 1 + tabs.length) % tabs.length;
          if (event.key === "Home") nextIndex = 0;
          if (event.key === "End") nextIndex = tabs.length - 1;
          if (nextIndex === null) return;
          event.preventDefault();
          tabs.forEach((candidate, candidateIndex) => {
            candidate.tabIndex = candidateIndex === nextIndex ? 0 : -1;
          });
          tabs[nextIndex].focus();
        });
      });

      dom.teacherOpenStudentButton?.addEventListener("click", () => {
        if (state.puzzle) setTab("student");
      });
      dom.teacherShareButton?.addEventListener("click", () => shareCurrentPuzzle(dom.teacherShareButton));
      dom.teacherPrintButton?.addEventListener("click", () => printCurrentPuzzle());
      dom.shareButton?.addEventListener("click", () => shareCurrentPuzzle(dom.shareButton));

      dom.pinForm?.addEventListener("submit", event => {
        event.preventDefault();
        const pin = (dom.pinInput?.value || "").trim();
        if (pin === state.teacherPin) {
          const callback = state.pinCallback;
          closeModal(dom.pinModal);
          state.pinCallback = null;
          callback?.();
          return;
        }
        if (dom.pinError) dom.pinError.style.display = "block";
      });

      dom.pinCancel?.addEventListener("click", () => dismissPinModal());

      dom.pinModal?.addEventListener("click", event => {
        if (event.target === event.currentTarget) {
          dismissPinModal();
        }
      });

      dom.pinModal?.addEventListener("keydown", event => {
        trapModalFocus(event, dom.pinModal);
        if (event.key === "Escape") {
          event.preventDefault();
          dismissPinModal();
        }
      });

      dom.studentNameModal?.addEventListener("keydown", event => {
        trapModalFocus(event, dom.studentNameModal);
        if (event.key === "Escape") {
          event.preventDefault();
          dismissStudentNameModal();
        }
      });

      dom.studentNameModal?.addEventListener("click", event => {
        if (event.target === event.currentTarget) {
          dismissStudentNameModal();
        }
      });

      dom.studentNameCancel?.addEventListener("click", () => dismissStudentNameModal());

      if (dom.studentNameForm) {
        dom.studentNameForm.addEventListener("submit", event => {
          event.preventDefault();
          const nom = dom.studentNomInput?.value.trim() || "";
          if (!nom) return;
          state.studentName = { nom, cognoms: dom.studentCognomsInput?.value.trim() || "" };
          closeModal(dom.studentNameModal, { restoreFocus: false });
          const callback = state.nameCallback;
          state.nameCallback = null;
          render();
          if (callback) callback();
        });
      }

      dom.wordDefinitionClose?.addEventListener("click", () => {
        closeWordDefinitionModal();
      });

      dom.wordDefinitionModal?.addEventListener("click", event => {
        if (event.target === event.currentTarget) {
          closeWordDefinitionModal();
        }
      });

      dom.wordDefinitionModal?.addEventListener("keydown", event => {
        trapModalFocus(event, dom.wordDefinitionModal);
        if (event.key === "Escape") {
          event.preventDefault();
          closeWordDefinitionModal();
        }
      });

      if (dom.pinChangeForm) {
        dom.pinChangeForm.addEventListener("submit", event => {
          event.preventDefault();
          const t = getTranslations();
          const newPin = dom.newPinInput.value.trim();
          const confirmPin = dom.confirmPinInput.value.trim();
          dom.pinChangeMessage.style.display = "block";
          // A PIN the teacher chose can only be changed by someone who knows it.
          if (dom.currentPinInput && !dom.currentPinInput.disabled && dom.currentPinInput.value.trim() !== state.teacherPin) {
            dom.pinChangeMessage.textContent = t.pin_current_wrong;
            dom.pinChangeMessage.className = "status-message is-error";
            return;
          }
          if (!/^\d{4,8}$/.test(newPin)) {
            dom.pinChangeMessage.textContent = t.pin_too_short;
            dom.pinChangeMessage.className = "status-message is-error";
            return;
          }
          if (isTrivialPin(newPin)) {
            dom.pinChangeMessage.textContent = t.pin_too_simple;
            dom.pinChangeMessage.className = "status-message is-error";
            return;
          }
          if (newPin !== confirmPin) {
            dom.pinChangeMessage.textContent = t.pin_change_mismatch;
            dom.pinChangeMessage.className = "status-message is-error";
            return;
          }
          // Keep the working PIN until the new one is really stored.
          if (!saveTeacherPin(newPin)) {
            dom.pinChangeMessage.textContent = t.msg_storage_unavailable;
            dom.pinChangeMessage.className = "status-message is-error";
            return;
          }
          state.teacherPin = newPin;
          if (dom.currentPinInput) dom.currentPinInput.value = "";
          dom.newPinInput.value = "";
          dom.confirmPinInput.value = "";
          dom.pinChangeMessage.textContent = t.pin_change_success;
          dom.pinChangeMessage.className = "status-message is-success";
          if (dom.pinChangeDetails) dom.pinChangeDetails.open = false;
          refreshDefaultPinWarning?.();
        });
      }

      if (dom.sendResultsButton) {
        const showFeedback = (key, formUrl = null) => {
          state.resultFeedback = key;
          state.resultFormUrl = formUrl;
          render();
          const target = formUrl ? dom.resultFormLink : dom.resultFeedback;
          target.scrollIntoView({ block: "nearest" });
        };
        const isOffline = () => {
          if (globalThis.navigator?.onLine !== false) return false;
          showFeedback("msg_send_offline");
          return true;
        };
        const refreshConnection = () => {
          if (state.resultFeedback === "msg_send_offline" || state.resultFeedback === "msg_send_retry" ||
              (state.resultFormUrl && !navigator.onLine)) {
            state.resultFormUrl = null;
            state.resultFeedback = navigator.onLine ? "msg_send_retry" : "msg_send_offline";
            render();
          }
        };
        window.addEventListener("online", refreshConnection);
        window.addEventListener("offline", refreshConnection);
        dom.resultFormLink.addEventListener("click", event => {
          if (isOffline()) event.preventDefault();
        });
        const submitResults = () => {
          const formParsed = state.formTemplate ? parseResultForm(state.formTemplate) : null;
          if (!formParsed || !state.puzzle || isOffline()) return;
          const t = getTranslations();
          const total = state.puzzle.words.length;
          const found = state.foundWordIds.size;
          // Each new clue raises a word's stage by one; repeats are free.
          const hintsUsed = Object.values(state.hintStages || {}).reduce((sum, stage) => sum + stage, 0);
          const resultat = `${found}/${total} · ${formatSecondsAsClock(playElapsedSeconds())} · ${formatCount(t, "result_hints", hintsUsed)}`;
          const url = buildFormSubmitUrl(
            formParsed,
            state.studentName.nom,
            state.studentName.cognoms,
            resultat,
            state.puzzle.title || ""
          );
          // With noopener even a successful open can return null. Always offer the same link.
          try {
            window.open(url, "_blank", "noopener");
          } catch {
            // Some browsers reject popups outright.
          }
          showFeedback("msg_form_opened", url);
        };

        dom.sendResultsButton.addEventListener("click", () => {
          const formParsed = state.formTemplate ? parseResultForm(state.formTemplate) : null;
          if (!formParsed || !state.puzzle) return;
          // Check the connection first: no point asking for a name we cannot send.
          if (isOffline()) return;
          if (!state.studentName.nom) {
            openStudentNameModal(submitResults);
            return;
          }
          submitResults();
        });
      }
    }

    return Object.freeze({
      bindEvents,
      focusResult,
      setTab,
      startStudentSession,
    });
  }

  return Object.freeze({
    createSessionController,
  });
});
