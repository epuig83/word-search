(function (global, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory(require("./core.js"));
    return;
  }
  global.WORD_SEARCH_APP_HELPERS = factory(global.WORD_SEARCH_CORE);
})(typeof globalThis !== "undefined" ? globalThis : this, function (core) {
  "use strict";

  if (!core) throw new Error("WORD_SEARCH_CORE is required.");

  const {
    SAMPLE_DIFFICULTIES,
    SAMPLE_SIZES,
    parseWords,
    serializeWords,
  } = core;

  function formatSecondsAsClock(totalSeconds) {
    const mins = Math.floor(totalSeconds / 60).toString().padStart(2, "0");
    const secs = (totalSeconds % 60).toString().padStart(2, "0");
    return `${mins}:${secs}`;
  }

  function formatTimerSummary(totalSeconds, translations) {
    if (totalSeconds <= 0) return translations.timer_none;
    if (totalSeconds % 60 === 0) return `${totalSeconds / 60} min`;
    return formatSecondsAsClock(totalSeconds);
  }

  function formatHintsSummary(hintsAllowed, translations) {
    if (hintsAllowed === -1) return translations.hints_unlimited;
    if (hintsAllowed === 0) return translations.hints_none;
    return String(hintsAllowed);
  }

  function buildSelectionPath(start, end) {
    const dr = end.row - start.row;
    const dc = end.col - start.col;
    const sr = Math.sign(dr);
    const sc = Math.sign(dc);
    const dist = Math.max(Math.abs(dr), Math.abs(dc));
    if (dr !== 0 && dc !== 0 && Math.abs(dr) !== Math.abs(dc)) return [];
    return Array.from({ length: dist + 1 }, (_, index) => ({
      row: start.row + sr * index,
      col: start.col + sc * index,
    }));
  }

  function generateSampleId() {
    if (globalThis.crypto?.randomUUID) {
      return globalThis.crypto.randomUUID();
    }
    return `sample-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  }

  const SAMPLE_TIMERS = new Set([0, 300, 600, 900, 1200]);
  const SAMPLE_HINTS = new Set([0, 1, 3, 5, -1]);

  function sanitizeStoredSample(rawSample) {
    if (!rawSample || typeof rawSample !== "object") return null;
    const id = typeof rawSample.id === "string" && rawSample.id ? rawSample.id : generateSampleId();
    const formTemplate = typeof rawSample.formTemplate === "string" ? rawSample.formTemplate : "";
    if (Object.hasOwn(rawSample, "snapshot")) {
      const config = core.decodePuzzleConfig(rawSample.snapshot);
      if (!config?.title.trim() || core.getDefinitionOverflows(config.words).length) return null;
      try {
        const puzzle = core.restorePuzzleSnapshot(config);
        const sheet = { id, title: config.title, sourceLang: config.lang, snapshot: rawSample.snapshot, formTemplate: formTemplate || config.formTemplate };
        if (Object.hasOwn(rawSample, "printBatch")) {
          const batch = rawSample.printBatch;
          const models = core.restorePrintBatch(puzzle, batch);
          sheet.printBatch = core.serializePrintBatch(models, batch.count, batch.solutions);
        }
        return sheet;
      } catch {
        return null;
      }
    }
    // Same 60-character cap as the topic field.
    const title = typeof rawSample.title === "string" ? rawSample.title.trim().slice(0, 60) : "";
    const rawWords = Array.isArray(rawSample.words)
      ? rawSample.words.join("\n")
      : typeof rawSample.words === "string"
        ? rawSample.words
        : "";
    const keepAccents = rawSample.keepAccents === true;
    const parsed = parseWords(rawWords, core.spellingVersion(keepAccents));
    if (!title || parsed.words.length < core.MIN_SAMPLE_WORDS) return null;

    const difficulty = SAMPLE_DIFFICULTIES.has(rawSample.difficulty) ? rawSample.difficulty : "easy";
    const size = SAMPLE_SIZES.has(String(rawSample.size)) ? String(rawSample.size) : "auto";
    // Only values the settings menus offer: anything else left the select blank.
    const timerDuration = SAMPLE_TIMERS.has(rawSample.timerDuration) ? rawSample.timerDuration : 0;
    const hintsAllowed = SAMPLE_HINTS.has(rawSample.hintsAllowed) ? rawSample.hintsAllowed : 3;

    return {
      id,
      title,
      words: serializeWords(parsed.words),
      ...(core.SAMPLE_LANGS.includes(rawSample.sourceLang) && { sourceLang: rawSample.sourceLang }),
      difficulty,
      size,
      timerDuration,
      hintsAllowed,
      definitionMode: rawSample.definitionMode === true,
      ...(keepAccents && { keepAccents: true }),
      formTemplate,
    };
  }

  function normalizeSampleTitle(title) {
    return String(title ?? "").normalize("NFC").trim().replace(/\s+/g, " ").toLowerCase();
  }

  function libraryEntryKey(sample) {
    const kind = sample.snapshot ? `sheet:${sample.sourceLang}` : "example";
    return `${kind}:${normalizeSampleTitle(sample.title)}`;
  }

  function mergeSamples(existingSamples, incomingSamples, lang) {
    const byTitle = new Map();
    existingSamples.forEach(sample => byTitle.set(libraryEntryKey(sample), sample));
    incomingSamples.forEach(sample => {
      const key = libraryEntryKey(sample);
      const previous = byTitle.get(key);
      byTitle.set(key, { ...sample, id: previous?.id || sample.id || generateSampleId() });
    });
    const samples = [...byTitle.values()];
    const reservedIds = new Set(samples.map(sample => sample.id));
    const seenIds = new Set();
    let suffix = 2;
    // Existing titles come first. Repair collisions deterministically so an older
    // library also gets stable choices on reload, even before its next save.
    const uniqueSamples = samples.map(sample => {
      if (!seenIds.has(sample.id)) {
        seenIds.add(sample.id);
        return sample;
      }
      let id;
      do { id = `${sample.id}-${suffix++}`; } while (reservedIds.has(id));
      reservedIds.add(id);
      return { ...sample, id };
    });
    return uniqueSamples.sort((left, right) => left.title.localeCompare(right.title, lang));
  }

  function readSharedPuzzleParam(url) {
    return new URLSearchParams(url.hash.slice(1)).get("p") ?? url.searchParams.get("p");
  }

  function clearSharedPuzzleParams(url) {
    url.searchParams.delete("p");
    const fragment = new URLSearchParams(url.hash.slice(1));
    if (fragment.has("p")) {
      fragment.delete("p");
      url.hash = fragment.toString();
    }
    return url;
  }

  async function shareUrlWithFallback({ url, share, writeText, prompt, promptMessage = "" }) {
    if (!url) throw new Error("url_required");

    if (typeof share === "function") {
      try {
        await share({ url });
        return "shared";
      } catch (error) {
        if (error?.name === "AbortError") return "cancelled";
      }
    }

    if (typeof writeText === "function") {
      try {
        await writeText(url);
        return "copied";
      } catch {
        // Continue to the prompt fallback when clipboard access is unavailable.
      }
    }

    if (typeof prompt === "function") {
      return prompt(promptMessage, url) === null ? "cancelled" : "prompted";
    }

    return "unavailable";
  }

  // Catalan, Spanish and English all use the singular for exactly one, so a "_one"
  // variant of the string is enough.
  function formatCount(strings, key, count) {
    return (count === 1 && strings[`${key}_one`] || strings[key]).replace("{count}", count);
  }

  return Object.freeze({
    formatCount,
    formatSecondsAsClock,
    formatTimerSummary,
    formatHintsSummary,
    buildSelectionPath,
    generateSampleId,
    sanitizeStoredSample,
    normalizeSampleTitle,
    libraryEntryKey,
    mergeSamples,
    readSharedPuzzleParam,
    clearSharedPuzzleParams,
    shareUrlWithFallback,
  });
});
