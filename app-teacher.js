(function (global, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
    return;
  }
  global.WORD_SEARCH_APP_TEACHER = factory();
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  function createTeacherController({
    dom,
    state,
    getTranslations,
    sampleLangs,
    allCategoryId,
    maxGridSize,
    minSampleWords,
    serializeWords,
    splitWordEntries,
    getDefinitionOverflows,
    readActivityVocabulary,
    setFormSourceLang,
    generatePuzzle,
    currentWorksheet,
    openWorksheet,
    replacementPrompt,
    maxDefinitionLength,
    normalizeWord,
    normalizeSampleTitle,
    libraryEntryKey,
    generateSampleId,
    mergeSamples,
    formatCount,
    sanitizeCustomSampleCollection,
    getBuiltInSamplePuzzles,
    getCustomSamplePuzzles,
    getVocabularyCategories,
    persistCustomSamples,
    setStatus,
    debounce,
    confirmDialog,
    syncFormTemplateFeedback,
    onFormChange,
  }) {
    const sampleOptions = new Map();

    function savedOptionValue(sample, lang) {
      return sample.snapshot ? `sheet:${lang}:${sample.id}` : `custom:${sample.id}`;
    }

    function savedWorksheets() {
      return sampleLangs.flatMap(lang => getCustomSamplePuzzles(lang)
        .filter(sample => sample.snapshot)
        .map(sample => ({ sample, lang })));
    }

    function savedWorksheet(snapshot) {
      const selected = sampleOptions.get(dom.sampleSelect.value)?.sample;
      if (selected?.snapshot === snapshot) return selected;
      const matches = savedWorksheets().filter(entry => entry.sample.snapshot === snapshot);
      return matches.length === 1 ? matches[0].sample : null;
    }

    function saveBatch(snapshot, batch) {
      const sheet = savedWorksheet(snapshot);
      if (!sheet) return "variants_save_hint";
      const previous = sheet.printBatch;
      if (previous) {
        // An import may have replaced this sheet since its preview was opened.
        // Only an explicit replacement may discard or change existing models.
        if (previous.variants.some((model, index) =>
          JSON.stringify(model) !== JSON.stringify(batch.variants[index]))) return "variants_save_hint";
        if (JSON.stringify(previous) === JSON.stringify(batch)) return "variants_saved";
      }
      sheet.printBatch = batch;
      if (persistCustomSamples()) {
        setStatus(null);
        return "variants_saved";
      }
      if (previous) sheet.printBatch = previous;
      else delete sheet.printBatch;
      return "variants_save_error";
    }

    function buildCurrentSampleFromForm() {
      const title = dom.titleInput.value.trim();
      if (!title) {
        setSampleStatus(getTranslations().msg_sample_requires_title, "error");
        return null;
      }

      const { words, sourceLang } = readActivityVocabulary();
      if (!validateDefinitions(words)) return null;
      if (words.length < minSampleWords) {
        setSampleStatus(getTranslations().msg_sample_requires_words, "error");
        return null;
      }

      return {
        id: generateSampleId(),
        title,
        words: serializeWords(words),
        sourceLang,
        difficulty: dom.difficultyInput.value,
        size: dom.sizeInput.value,
        timerDuration: Number(dom.timerInput?.value) || 0,
        hintsAllowed: Number(dom.hintsInput?.value) || 0,
        definitionMode: dom.definitionMode.checked,
        ...(dom.keepAccents.checked && { keepAccents: true }),
        formTemplate: dom.formTemplateInput?.value.trim() || "",
      };
    }

    async function importCustomSamplesFromFile(file) {
      if (!file) return;

      try {
        const text = await file.text();
        let parsed;
        try {
          parsed = JSON.parse(text);
        } catch {
          setSampleStatus(getTranslations().msg_import_invalid, "error");
          return;
        }

        const rawSamples = parsed && typeof parsed === "object" && parsed.samples ? parsed.samples : parsed;
        // Validate before sanitization can shorten a definition. Reject the whole
        // import so its original file and the current library remain intact.
        const oversized = sampleLangs.flatMap(lang => Array.isArray(rawSamples?.[lang]) ? rawSamples[lang] : [])
          .flatMap(sample => getDefinitionOverflows(Array.isArray(sample?.words) ? sample.words.join("\n") : sample?.words || ""));
        if (oversized.length) {
          setSampleStatus(definitionWarning(oversized), "error");
          return;
        }
        const importedSamples = sanitizeCustomSampleCollection(rawSamples, { importing: true });
        const totalImported = sampleLangs.reduce((sum, lang) => sum + importedSamples[lang].length, 0);

        if (!totalImported) {
          setSampleStatus(getTranslations().msg_import_empty, "error");
          return;
        }

        // Saving asks before replacing an example with the same title; importing must too.
        const replaced = sampleLangs.reduce((sum, lang) => {
          const saved = new Set((state.customSamples[lang] || []).map(libraryEntryKey));
          return sum + importedSamples[lang].filter(sample => saved.has(libraryEntryKey(sample))).length;
        }, 0);
        if (replaced && !(await confirmDialog({ message: getTranslations().msg_confirm_import_replace.replace("{count}", replaced) }))) {
          return;
        }

        const previous = state.customSamples;
        state.customSamples = Object.fromEntries(sampleLangs.map(lang =>
          [lang, mergeSamples(previous[lang], importedSamples[lang], lang)]));

        if (!persistCustomSamples()) {
          state.customSamples = previous;
          return;
        }

        renderSampleOptions();
        setSampleStatus(formatCount(getTranslations(), "msg_import_success", totalImported), "success");
      } catch (error) {
        setSampleStatus(error.message === "invalid_snapshot" ? getTranslations().sheet_invalid : getTranslations().msg_import_read_error, "error");
      } finally {
        dom.importSamplesInput.value = "";
      }
    }

    function updateWordsHelper() {
      if (!dom.wordsCount || !dom.wordsFeedback) return;
      const t = getTranslations();
      const { words } = readActivityVocabulary();
      const count = words.length;
      const countTone = count >= 3 ? "ready" : count > 0 ? "sparse" : "";
      const feedbackKey = count >= 3 ? "words_summary_ready" : count > 0 ? "words_summary_sparse" : "words_summary_empty";

      // Name every line parseWords drops, so nothing disappears silently. Two-letter
      // words such as "os" are valid; single letters get their own hint.
      const shortWords = [];
      const skippedWords = [];
      const strippedWords = [];
      const seen = new Set();
      let distinctValid = 0;
      splitWordEntries(dom.wordsInput.value).forEach(({ token, word }) => {
        const cleaned = normalizeWord(word, dom.keepAccents.checked);
        if (cleaned.length === 1) shortWords.push(token);
        else if (cleaned.length === 0 || seen.has(cleaned)) skippedWords.push(token);
        else {
          distinctValid += 1;
          // Letters (accented too, or with a separate accent mark), spaces, apostrophes,
          // hyphens and the Catalan middle dot are expected; digits or other symbols vanish.
          if (/[^\p{L}\p{M}\s'’\-·.]/u.test(word)) strippedWords.push(word);
        }
        seen.add(cleaned);
      });

      // Mirror the WORD_TOO_LONG generation error before the teacher submits. On
      // Automatic the limit is the biggest board.
      const fixedSize = Number(dom.sizeInput?.value);
      const sizeLimit = fixedSize || maxGridSize;
      const tooLong = sizeLimit ? words.find(word => word.cleaned.length > sizeLimit) : null;

      const messages = [];
      dom.definitionModeHelp.hidden = !dom.definitionMode.checked;
      const issue = definitionIssue(words);
      dom.wordsInput.setAttribute("aria-invalid", String(Boolean(issue)));
      if (issue) messages.push(issue);
      if (tooLong) {
        const tooLongMsg = fixedSize ? t.msg_puzzle_word_too_long : t.msg_word_over_max;
        messages.push(tooLongMsg.replace("{word}", tooLong.display).replace("{max}", sizeLimit));
      }
      if (shortWords.length) messages.push(t.words_too_short.replace("{words}", shortWords.join(", ")));
      if (skippedWords.length) messages.push(t.words_skipped.replace("{words}", skippedWords.join(", ")));
      if (strippedWords.length) messages.push(t.words_symbols_removed.replace("{words}", strippedWords.join(", ")));
      // parseWords keeps only the first MAX_WORDS distinct words.
      if (distinctValid > count) {
        messages.push(formatCount(t, "words_over_limit", distinctValid - count).replace("{max}", count));
      }

      dom.wordsCount.textContent = formatCount(t, "words_count", count);
      dom.wordsCount.className = "words-count-pill" + (countTone ? ` is-${countTone}` : "");
      const feedbackTone = messages.length ? "sparse" : countTone;
      dom.wordsFeedback.textContent = messages.length ? messages.join(" ") : t[feedbackKey];
      dom.wordsFeedback.className = "words-feedback" + (feedbackTone ? ` is-${feedbackTone}` : "");

      if (dom.clearWordsButton) dom.clearWordsButton.disabled = dom.wordsInput.value.length === 0;
    }

    function definitionWarning(entries) {
      return getTranslations().words_definitions_too_long
        .replace("{max}", maxDefinitionLength)
        .replace("{definitions}", entries.map(entry => `${entry.word} (${entry.length}/${maxDefinitionLength})`).join(", "));
    }

    function definitionIssue(words) {
      const oversized = getDefinitionOverflows(dom.wordsInput.value);
      if (oversized.length) return definitionWarning(oversized);
      if (!dom.definitionMode.checked) return "";
      const missing = words.filter(word => !word.definition);
      if (!missing.length) return "";
      return getTranslations().definitions_missing.replace("{words}", () => missing.map(word => word.display).join(", "));
    }

    function validateDefinitions(words) {
      const issue = definitionIssue(words);
      if (!issue) return true;
      updateWordsHelper();
      setStatus(issue, "error");
      dom.wordsInput.focus();
      return false;
    }

    function syncWordsUi({ notifyChange = true } = {}) {
      updateWordsHelper();
      renderLibrary();
      if (notifyChange) onFormChange?.();
    }

    function isFormDirty() {
      if (dom.titleInput.value.trim() || dom.wordsInput.value.trim() || dom.formTemplateInput.value.trim() ||
          dom.definitionMode.checked || dom.keepAccents.checked || dom.vocabularyLang.value !== state.lang) return true;
      return [dom.difficultyInput, dom.sizeInput, dom.timerInput, dom.hintsInput].some(select => {
        const initial = select.querySelector("option[selected]") || select.options[0];
        return select.value !== initial.value;
      });
    }

    // Sample actions sit far above #status-message, so they report next to their own
    // controls. The line is cleared whenever the options are rebuilt (save, delete,
    // language switch), so it never shows a stale message or language.
    function setSampleStatus(message, tone) {
      if (!dom.sampleStatus) return setStatus(message, tone);
      dom.sampleStatus.textContent = message;
      dom.sampleStatus.className = `status-message is-${tone}`;
      dom.sampleStatus.hidden = false;
      const container = dom.sampleStatus.closest("details");
      if (container) container.open = true;
    }

    function renderSampleOptions(selectedValue = dom.sampleSelect.value.startsWith("sheet:") ? dom.sampleSelect.value : "") {
      if (dom.sampleStatus) dom.sampleStatus.hidden = true;
      const builtInSamples = getBuiltInSamplePuzzles(state.lang);
      const templates = getCustomSamplePuzzles(state.lang).filter(sample => !sample.snapshot);
      const sheets = savedWorksheets().sort((a, b) => a.sample.title.localeCompare(b.sample.title, state.lang));
      const languages = new Intl.DisplayNames([state.lang], { type: "language" });
      const t = getTranslations();
      if (dom.teacherReadyNote.dataset.t === "sheet_saved") {
        dom.teacherReadyNote.dataset.t = "teacher_ready_note";
        dom.teacherReadyNote.textContent = t.teacher_ready_note;
      }
      dom.sampleSelect.innerHTML = "";
      sampleOptions.clear();

      const placeholderOption = document.createElement("option");
      placeholderOption.value = "";
      placeholderOption.textContent = t.sample_placeholder;
      dom.sampleSelect.appendChild(placeholderOption);

      const titleCounts = new Map();
      for (const sample of [...builtInSamples, ...templates]) {
        const title = normalizeSampleTitle(sample.title);
        titleCounts.set(title, (titleCounts.get(title) || 0) + 1);
      }
      const groups = [
        [t.sheet_group, sheets],
        [t.sample_group_builtin, builtInSamples.map(sample => ({ sample }))],
        [t.sample_group_custom, templates.map(sample => ({ sample, lang: state.lang }))],
      ];
      // Older libraries can hold two sheets with the same title and content
      // language under different menu languages. Keep both selectable.
      const sheetCounts = new Map();
      const sheetNumbers = new Map();
      for (const { sample } of sheets) {
        const key = libraryEntryKey(sample);
        sheetCounts.set(key, (sheetCounts.get(key) || 0) + 1);
      }
      for (const [label, entries] of groups) {
        if (!entries.length) continue;
        const group = document.createElement("optgroup");
        group.label = label;
        entries.forEach(({ sample, lang }, index) => {
          const option = document.createElement("option");
          option.value = lang ? savedOptionValue(sample, lang) : `builtin:${index}`;
          option.textContent = sample.title;
          if (sample.snapshot) {
            option.textContent += ` · ${languages.of(sample.sourceLang)}`;
            const key = libraryEntryKey(sample);
            if (sheetCounts.get(key) > 1) {
              const number = (sheetNumbers.get(key) || 0) + 1;
              sheetNumbers.set(key, number);
              option.textContent += ` (${number})`;
            }
          } else if (lang && titleCounts.get(normalizeSampleTitle(sample.title)) > 1) {
            option.textContent += ` · ${label}`;
          }
          sampleOptions.set(option.value, { sample, lang, label: option.textContent });
          group.appendChild(option);
        });
        dom.sampleSelect.appendChild(group);
      }

      dom.sampleSelect.value = selectedValue;
      if (dom.sampleSelect.value !== selectedValue) {
        dom.sampleSelect.value = "";
      }
      updateDeleteSampleButton();
    }

    function updateDeleteSampleButton() {
      const selected = sampleOptions.get(dom.sampleSelect.value);
      dom.deleteSampleButton.disabled = !selected?.lang;
      dom.loadSampleButton.textContent = selected?.sample.snapshot ? getTranslations().sheet_open : getTranslations().btn_example;
    }

    let undoTimeoutId = null;
    let undoSnapshot = null;

    function clearPendingUndo() {
      clearTimeout(undoTimeoutId);
      undoTimeoutId = null;
      undoSnapshot = null;
      if (dom.sampleUndoToast) dom.sampleUndoToast.hidden = true;
    }

    function commitPendingUndo() {
      if (!undoSnapshot) return;
      clearPendingUndo();
      persistCustomSamples();
    }

    function deleteCurrentSample() {
      const selected = sampleOptions.get(dom.sampleSelect.value);
      if (!selected?.lang) return;
      const { sample, lang } = selected;

      commitPendingUndo();
      state.customSamples[lang] = getCustomSamplePuzzles(lang).filter(item => item.id !== sample.id);
      renderSampleOptions();

      undoSnapshot = { lang, sample };
      if (dom.sampleUndoToast) {
        dom.sampleUndoToast.hidden = false;
        const container = dom.sampleUndoToast.closest("details");
        if (container) container.open = true;
      }
      undoTimeoutId = setTimeout(() => commitPendingUndo(), 5000);
    }

    async function undoLastDelete() {
      if (!undoSnapshot) return;
      const { lang, sample } = undoSnapshot;
      clearPendingUndo();
      const titleKey = libraryEntryKey(sample);
      const sameTitle = item => libraryEntryKey(item) === titleKey;
      if (state.customSamples[lang].some(sameTitle)) {
        dom.sampleSelect.focus();
        const replace = await confirmDialog({ message: getTranslations().msg_confirm_undo_replace });
        if (!replace) return;
      }
      const current = state.customSamples[lang];
      const restored = mergeSamples(current, [sample], lang);
      state.customSamples[lang] = restored;
      if (!persistCustomSamples()) {
        state.customSamples[lang] = current;
        return;
      }
      renderSampleOptions(sample.snapshot || lang === state.lang ? savedOptionValue(restored.find(sameTitle), lang) : "");
      setSampleStatus(sample.snapshot ? getTranslations().sheet_restored : getTranslations().msg_sample_restored, "success");
    }

    async function loadSelectedSample() {
      const value = dom.sampleSelect.value;
      const sample = sampleOptions.get(value)?.sample;
      if (!sample) {
        setSampleStatus(getTranslations().msg_choose_sample, "error");
        return;
      }

      const message = sample.snapshot ? getTranslations().sheet_confirm_open : getTranslations().msg_confirm_replace;
      const prompt = replacementPrompt({ message: isFormDirty() ? message : "", snapshot: sample.snapshot });
      if (prompt && !(await confirmDialog(prompt))) return;
      if (state.workspaceConflict) return;

      if (sample.snapshot) {
        if (openWorksheet(sample)) renderSampleOptions(value);
        else setSampleStatus(getTranslations().sheet_invalid, "error");
        return;
      }

      setFormSourceLang(sample.sourceLang || state.lang);
      dom.titleInput.value = sample.title;
      dom.wordsInput.value = sample.words;
      dom.difficultyInput.value = sample.difficulty;
      dom.sizeInput.value = sample.size;
      if (dom.timerInput && sample.timerDuration !== undefined) dom.timerInput.value = String(sample.timerDuration);
      if (dom.hintsInput && sample.hintsAllowed !== undefined) dom.hintsInput.value = String(sample.hintsAllowed);
      dom.definitionMode.checked = sample.definitionMode === true;
      dom.keepAccents.checked = sample.keepAccents === true;
      if (dom.formTemplateInput) {
        dom.formTemplateInput.value = sample.formTemplate || "";
        syncFormTemplateFeedback();
      }
      syncWordsUi();
      await generatePuzzle({ replacementConfirmed: true });
    }

    function appendLibraryWord(word, definition) {
      const currentWords = dom.wordsInput.value
        .split("\n")
        .map(entry => entry.trim())
        .filter(Boolean);
      if (readActivityVocabulary().words.some(entry => entry.id === normalizeWord(word, dom.keepAccents.checked))) return;

      const entry = definition ? `${word}: ${definition}` : word;
      dom.wordsInput.value = [...currentWords, entry].join("\n");
      setStatus(null);
      syncWordsUi();
    }

    function librarySearchKey(value) {
      // A teacher can type "brac" to find "braç"; adding it keeps the spelling.
      return normalizeWord(value).replace(/Ç/g, "C");
    }

    function renderLibrary() {
      const lang = dom.vocabularyLang.value;
      const search = librarySearchKey(dom.libSearch.value);
      const categories = getVocabularyCategories(lang);
      const categoryEntries = Object.entries(categories);
      // Starting on null showed "choose a category" on first load on every device, not
      // just on mobile as the string name suggests. Open on the first category instead.
      if (!state.activeCategory && categoryEntries.length) {
        state.activeCategory = categoryEntries[0][0];
      }
      const isAllCategoriesSelected = state.activeCategory === allCategoryId;

      dom.libCategories.innerHTML = "";
      const allButton = document.createElement("button");
      allButton.type = "button";
      allButton.className = "category-chip" + (isAllCategoriesSelected ? " is-active" : "");
      allButton.setAttribute("aria-pressed", String(isAllCategoriesSelected));
      allButton.textContent = getTranslations().all_categories;
      allButton.addEventListener("click", () => selectCategory(allCategoryId));
      dom.libCategories.appendChild(allButton);

      categoryEntries.forEach(([categoryId, category]) => {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "category-chip" + (state.activeCategory === categoryId ? " is-active" : "");
        button.setAttribute("aria-pressed", String(state.activeCategory === categoryId));
        button.textContent = category.label;
        button.lang = lang;
        button.addEventListener("click", () => selectCategory(categoryId));
        dom.libCategories.appendChild(button);
      });

      setRovingGroup(dom.libCategories, getTranslations().lib_categories_label,
        dom.libCategories.querySelector('[aria-pressed="true"]'));

      dom.libResults.innerHTML = "";
      let wordsToShow = [];
      const shouldShowCategoryPrompt = !state.activeCategory && !search;
      // A search looks through every category: a word from another topic must not
      // read as "no results" just because a different category chip is active.
      if (!search && state.activeCategory && state.activeCategory !== allCategoryId && categories[state.activeCategory]) {
        wordsToShow = categories[state.activeCategory].words;
      } else if (!shouldShowCategoryPrompt) {
        categoryEntries.forEach(([, category]) => wordsToShow.push(...category.words));
      }

      wordsToShow = [...new Set(wordsToShow)]
        .filter(word => librarySearchKey(word).includes(search))
        .sort((left, right) => left.localeCompare(right, lang));

      const addedWords = new Set(readActivityVocabulary().words.map(word => word.id));
      const chipColors = ["chip-green", "chip-blue", "chip-orange", "chip-purple", "chip-teal"];
      const wordCategoryIndex = new Map();
      categoryEntries.forEach(([, category], index) => {
        category.words.forEach(word => {
          const key = normalizeWord(word);
          if (!wordCategoryIndex.has(key)) wordCategoryIndex.set(key, index);
        });
      });
      const activeCatColorClass = !search && state.activeCategory && state.activeCategory !== allCategoryId
        ? chipColors[categoryEntries.findIndex(([id]) => id === state.activeCategory) % chipColors.length]
        : null;

      if (!wordsToShow.length) {
        const emptyState = document.createElement("p");
        emptyState.className = "library-empty-state";
        emptyState.textContent = shouldShowCategoryPrompt
          ? getTranslations().lib_empty_mobile
          : getTranslations().lib_empty_search;
        dom.libResults.appendChild(emptyState);
        return;
      }

      wordsToShow.forEach(word => {
        const button = document.createElement("button");
        button.type = "button";
        const categoryIndex = wordCategoryIndex.get(normalizeWord(word)) ?? 0;
        const colorClass = activeCatColorClass ?? chipColors[categoryIndex % chipColors.length];
        const isAdded = addedWords.has(normalizeWord(word, dom.keepAccents.checked));
        button.className = `lib-word-chip ${colorClass}${isAdded ? " is-added" : ""}`;
        button.textContent = word;
        button.lang = lang;
        button.disabled = isAdded;
        button.addEventListener("click", () => {
          appendLibraryWord(word, categories[state.activeCategory]?.definitions?.[word]);
          focusLibraryChipAfter(word);
        });
        dom.libResults.appendChild(button);
      });
      setRovingGroup(dom.libResults, getTranslations().lib_words_label);
    }

    // Both helpers run after renderLibrary() replaced every chip, which drops focus to
    // <body>. Put it back where a keyboard or screen reader user left off.
    function selectCategory(categoryId) {
      state.activeCategory = categoryId;
      renderLibrary();
      dom.libCategories.querySelector('[aria-pressed="true"]')?.focus();
    }

    function focusLibraryChipAfter(word) {
      const chips = [...dom.libResults.querySelectorAll(".lib-word-chip")];
      const index = chips.findIndex(chip => chip.textContent === word);
      const next = chips.slice(index + 1).find(chip => !chip.disabled) ||
        chips.slice(0, Math.max(index, 0)).reverse().find(chip => !chip.disabled);
      if (next) moveRovingFocus(dom.libResults, next);
      else dom.wordsInput.focus();
    }

    // Each chip group is one Tab stop (a WAI-ARIA toolbar): Tab reaches the active
    // category or the first word, arrows/Home/End move inside, so reaching "Create"
    // no longer means tabbing through every chip in the library.
    function setRovingGroup(container, label, current) {
      container.setAttribute("role", "toolbar");
      container.setAttribute("aria-label", label);
      const items = [...container.querySelectorAll("button:not(:disabled)")];
      const stop = items.includes(current) ? current : items[0];
      items.forEach(item => { item.tabIndex = item === stop ? 0 : -1; });
    }

    function moveRovingFocus(container, target) {
      container.querySelectorAll("button").forEach(item => { item.tabIndex = item === target ? 0 : -1; });
      target.focus();
    }

    function handleRovingKeys(event) {
      const steps = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };
      const items = [...event.currentTarget.querySelectorAll("button:not(:disabled)")];
      const index = items.indexOf(document.activeElement);
      if (index < 0) return;
      let target;
      if (event.key in steps) target = items[(index + steps[event.key] + items.length) % items.length];
      else if (event.key === "Home") target = items[0];
      else if (event.key === "End") target = items[items.length - 1];
      else return;
      event.preventDefault();
      moveRovingFocus(event.currentTarget, target);
    }

    async function saveLibraryEntry(sample) {
      if (!sample) return;
      const t = getTranslations();
      const key = libraryEntryKey(sample);
      const sameEntry = item => libraryEntryKey(item) === key;
      let lang = state.lang;
      if (sample.snapshot) {
        const matches = savedWorksheets().filter(entry => sameEntry(entry.sample));
        const selected = sampleOptions.get(dom.sampleSelect.value);
        const existing = matches.find(entry => entry.sample === selected?.sample)
          || matches.find(entry => entry.sample.snapshot === sample.snapshot)
          || matches.find(entry => entry.lang === sample.sourceLang) || matches[0];
        lang = existing?.lang || sample.sourceLang;
      }
      const previous = getCustomSamplePuzzles(lang).find(sameEntry);
      if (previous) {
        if (previous.printBatch && previous.snapshot === sample.snapshot && !sample.printBatch) {
          sample.printBatch = previous.printBatch;
        }
        const message = sample.snapshot
          ? t.sheet_confirm_replace.replace("{sheet}", () => sampleOptions.get(savedOptionValue(previous, lang)).label)
          : t.msg_confirm_replace_custom_sample;
        if (!(await confirmDialog({ message }))) return;
      }
      const current = getCustomSamplePuzzles(lang);
      const saved = mergeSamples(current, [sample], lang);
      state.customSamples[lang] = saved;
      if (!persistCustomSamples()) {
        state.customSamples[lang] = current;
        return;
      }
      renderSampleOptions(savedOptionValue(saved.find(sameEntry), lang));
      if (sample.snapshot) {
        setStatus(null);
        dom.teacherReadyNote.dataset.t = "sheet_saved";
        dom.teacherReadyNote.textContent = t.sheet_saved;
      } else {
        setSampleStatus(t.msg_sample_saved, "success");
      }
    }

    function bindEvents() {
      // Set the initial layout once. Rotating a device keeps the teacher's choice.
      dom.libSearch.closest("details").open = !globalThis.matchMedia?.("(max-width: 640px)")?.matches;
      dom.sampleSelect.addEventListener("change", () => updateDeleteSampleButton());

      dom.loadSampleButton.addEventListener("click", () => {
        if (!sampleOptions.size) {
          setSampleStatus(getTranslations().msg_no_examples, "error");
          return;
        }

        loadSelectedSample();
      });

      if (dom.deleteSampleButton) {
        dom.deleteSampleButton.addEventListener("click", () => deleteCurrentSample());
      }

      if (dom.sampleUndoButton) {
        dom.sampleUndoButton.addEventListener("click", () => undoLastDelete());
        // Closing the page inside the undo window must still store the deletion.
        globalThis.addEventListener?.("pagehide", () => commitPendingUndo());
      }

      dom.saveSampleButton.addEventListener("click", () => saveLibraryEntry(buildCurrentSampleFromForm()));
      dom.saveWorksheetButton.addEventListener("click", () => saveLibraryEntry(currentWorksheet()));

      dom.exportSamplesButton.addEventListener("click", () => {
        const totalSamples = sampleLangs.reduce((sum, lang) => sum + getCustomSamplePuzzles(lang).length, 0);
        if (!totalSamples) {
          setSampleStatus(getTranslations().msg_export_no_samples, "error");
          return;
        }

        const payload = JSON.stringify({
          version: 1,
          exportedAt: new Date().toISOString(),
          samples: state.customSamples,
        }, null, 2);

        const blob = new Blob([payload], { type: "application/json" });
        const url = window.URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url;
        link.download = "word-search-examples.json";
        document.body.appendChild(link);
        link.click();
        link.remove();
        window.URL.revokeObjectURL(url);
        setSampleStatus(getTranslations().msg_export_success, "success");
      });

      dom.importSamplesButton.addEventListener("click", () => dom.importSamplesInput.click());
      dom.importSamplesInput.addEventListener("change", event => importCustomSamplesFromFile(event.target.files?.[0]));

      dom.clearWordsButton?.addEventListener("click", () => {
        dom.wordsInput.value = "";
        setStatus(null);
        syncWordsUi();
        dom.wordsInput.focus();
      });

      let searchTimer;
      dom.libSearch.addEventListener("input", () => {
        clearTimeout(searchTimer);
        searchTimer = setTimeout(renderLibrary, 150);
      });
      dom.libSearch.form.addEventListener("submit", event => {
        event.preventDefault();
        clearTimeout(searchTimer);
        renderLibrary();
        dom.libResults.querySelector("button:enabled")?.focus();
      });
      dom.libCategories.addEventListener("keydown", handleRovingKeys);
      dom.libResults.addEventListener("keydown", handleRovingKeys);
      // Native input/change events already notify the form synchronously. This
      // delayed refresh must not overwrite a more recent submission error.
      dom.wordsInput.addEventListener("input", debounce(() => syncWordsUi({ notifyChange: false }), 200));
      dom.definitionMode.addEventListener("change", updateWordsHelper);
      dom.vocabularyLang.addEventListener("change", () => {
        setFormSourceLang(dom.vocabularyLang.value);
        state.activeCategory = null;
        syncWordsUi({ notifyChange: false });
      });
      dom.keepAccents.addEventListener("change", () => syncWordsUi({ notifyChange: false }));
    }

    return Object.freeze({
      savedWorksheet,
      saveBatch,
      validateDefinitions,
      bindEvents,
      renderLibrary,
      renderSampleOptions,
      syncWordsUi,
      updateWordsHelper,
    });
  }

  return Object.freeze({
    createTeacherController,
  });
});
