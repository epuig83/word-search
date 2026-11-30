(function (global, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
    return;
  }
  global.WORD_SEARCH_CORE = factory();
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const LETTERS = "ABCDEFGHIJKLMNÑOPQRSTUVWXYZ";
  // Only Spanish uses Ñ as filler. Words and saved grids keep their own letters.
  const LETTERS_NO_ENYE = LETTERS.replace("Ñ", "");
  function fillerLettersForLang(lang) {
    return lang === "en" || lang === "ca" ? LETTERS_NO_ENYE : LETTERS;
  }
  // If exceeded, buildPuzzleData throws and the UI shows the generic msg_puzzle_error.
  const MAX_GENERATION_ATTEMPTS = 180;
  const MAX_GRID_SIZE = 22;
  // Placement is O(size² × directions × wordLength) per word per attempt.
  // Both synchronous and cooperative callers keep these work budgets.
  const MAX_WORDS = 60;
  const MAX_GENERATION_MS = 1500;
  const MAX_DEFINITION_LENGTH = 160;
  const MIN_SAMPLE_WORDS = 2;
  const SAMPLE_LANGS = ["ca", "es", "en"];
  const SAMPLE_DIFFICULTIES = new Set(["easy", "medium", "hard"]);
  const SAMPLE_SIZES = new Set(["auto", "8", "10", "12", "14", "16"]);
  const SHARED_PUZZLE_VERSION = 3;
  const MAX_SHARED_BYTES = 64 * 1024;

  function createEmptyCustomSamples() {
    return { ca: [], es: [], en: [] };
  }

  function normalizeWord(value) {
    // Keep Ñ and Ç as letters, including when pasted as separate combining marks.
    return String(value ?? "")
      .normalize("NFC")
      .toUpperCase()
      // The one-character Catalan Ŀ has no decomposition; keep its L.
      .replace(/Ŀ/g, "L")
      // Ligatures have no NFD decomposition, so spell them out instead of dropping them.
      .replace(/Œ/g, "OE")
      .replace(/Æ/g, "AE")
      .replace(/Ñ/g, "\u0000")
      .normalize("NFD")
      .replace(/C\u0327/g, "Ç")
      .split("\u0000").join("Ñ")
      .replace(/[^A-ZÑÇ]/g, "");
  }

  // A "word: definition" line is one entry, so its definition may contain commas.
  // Other lines split on tabs, commas and semicolons. `token` is the raw entry.
  function splitWordEntries(rawText) {
    return String(rawText ?? "").split("\n").flatMap(line => {
      const colon = line.indexOf(":");
      if (colon === -1) return line.split(/[\t,;]+/).map(token => ({ token: token.trim(), word: token.trim(), definition: "" }));
      const definition = line.slice(colon + 1).trim();
      return [{
        token: line.trim(),
        word: line.slice(0, colon).trim(),
        definition: definition.slice(0, MAX_DEFINITION_LENGTH),
        definitionLength: definition.length,
      }];
    }).filter(entry => entry.token);
  }

  function parseWords(rawText, version = SHARED_PUZZLE_VERSION) {
    const words = [];
    const seen = new Set();
    for (const { word, definition } of splitWordEntries(rawText)) {
      const spelling = normalizeWord(word);
      // Earlier boards placed C and saved progress under that same spelling.
      const cleaned = version < 3 ? spelling.replace(/Ç/g, "C") : spelling;
      if (cleaned.length >= 2 && !seen.has(cleaned)) {
        seen.add(cleaned);
        words.push({ id: cleaned, cleaned, display: word, definition });
        if (words.length >= MAX_WORDS) break;
      }
    }
    return { words };
  }

  function getDefinitionOverflows(rawText) {
    return splitWordEntries(rawText)
      .filter(entry => entry.definitionLength > MAX_DEFINITION_LENGTH)
      .map(entry => ({ word: entry.word, length: entry.definitionLength }));
  }

  function countValidWords(rawText) {
    return parseWords(rawText).words.length;
  }

  function serializeWords(words) {
    return words.map(word => word.definition ? `${word.display}: ${word.definition}` : word.display).join("\n");
  }

  function wordListText(word, definitionMode, showAnswer = false) {
    if (!definitionMode) return word.display;
    return showAnswer ? `${word.display} — ${word.definition}` : word.definition;
  }

  function normalizeSharedSize(value) {
    const size = String(value ?? "");
    if (SAMPLE_SIZES.has(size)) return size;
    const numeric = Number(size);
    if (Number.isInteger(numeric) && numeric >= 3 && numeric <= MAX_GRID_SIZE) {
      return String(numeric);
    }
    return "auto";
  }

  function sameCell(left, right) {
    return Boolean(left && right && left.row === right.row && left.col === right.col);
  }

  function buildPlacementRecord(word, cells, placementId) {
    return {
      wordId: word.id,
      display: word.display,
      cells,
      key: cells.map(cell => `${cell.row}:${cell.col}`).join("|"),
      reversedKey: [...cells].reverse().map(cell => `${cell.row}:${cell.col}`).join("|"),
      placementId,
    };
  }

  function serializeGridRows(grid) {
    return grid.map(row => row.join(""));
  }

  function parseGridRows(rawRows) {
    if (!Array.isArray(rawRows) || rawRows.length < 3 || rawRows.length > MAX_GRID_SIZE) {
      return null;
    }

    const normalizedRows = rawRows.map(row => typeof row === "string" ? normalizeWord(row) : "");
    const size = normalizedRows.length;
    if (normalizedRows.some(row => row.length !== size)) {
      return null;
    }

    return normalizedRows.map(row => row.split(""));
  }

  function serializePlacementCells(cells) {
    return cells.map(cell => `${cell.row}.${cell.col}`).join(",");
  }

  function parsePlacementCells(rawPath, expectedLength, size) {
    if (typeof rawPath !== "string" || !rawPath) {
      return null;
    }

    const cells = rawPath.split(",").map(token => {
      if (!/^\d+\.\d+$/.test(token)) return null;
      const [row, col] = token.split(".").map(Number);
      if (!Number.isInteger(row) || !Number.isInteger(col) || row < 0 || col < 0 || row >= size || col >= size) {
        return null;
      }
      return { row, col };
    });

    if (cells.length < 2 || cells.length !== expectedLength || cells.some(cell => cell === null)) {
      return null;
    }

    const dr = cells[1].row - cells[0].row;
    const dc = cells[1].col - cells[0].col;
    if (Math.max(Math.abs(dr), Math.abs(dc)) !== 1 || cells.some((cell, index) => (
      cell.row !== cells[0].row + index * dr || cell.col !== cells[0].col + index * dc
    ))) return null;

    return cells;
  }

  function calculateAutoSize(words) {
    const longest = words.reduce((max, word) => Math.max(max, word.cleaned.length), 0);
    const total = words.reduce((sum, word) => sum + word.cleaned.length, 0);
    return Math.min(MAX_GRID_SIZE, Math.max(longest + 2, Math.ceil(Math.sqrt(total * 1.6)) + 2));
  }

  function buildEmptyGrid(size) {
    return Array.from({ length: size }, () => Array(size).fill(""));
  }

  // Both entry points consume the same placement algorithm. A row is a small,
  // bounded unit of work, including on the largest supported board.
  function* puzzleSteps(words, requestedSize, difficultyKey, metadata, options = {}) {
    const random = options.random || Math.random;
    const size = requestedSize === "auto" ? calculateAutoSize(words) : Number(requestedSize);
    const directions = [{ row: 0, col: 1 }, { row: 1, col: 0 }];
    if (difficultyKey !== "easy") directions.push({ row: 1, col: 1 });
    if (difficultyKey === "hard") {
      directions.push(
        { row: 1, col: -1 },
        { row: 0, col: -1 },
        { row: -1, col: 0 },
        { row: -1, col: -1 },
        { row: -1, col: 1 }
      );
    }

    const tooLong = words.find(w => w.cleaned.length > size);
    if (tooLong) throw new Error(`WORD_TOO_LONG:${tooLong.display}`);

    const deadline = Date.now() + MAX_GENERATION_MS;
    for (let attempt = 0; attempt < MAX_GENERATION_ATTEMPTS; attempt++) {
      // Give up on wall-clock time as well as attempt count: a hard word set can burn
      // all 180 attempts and each one gets slower as the grid fills.
      if (attempt > 0 && Date.now() > deadline) break;
      const grid = buildEmptyGrid(size);
      const placements = [];
      let success = true;

      for (const word of words) {
        const optionsForWord = [];
        for (let row = 0; row < size; row++) {
          if (Date.now() > deadline) throw new Error("Error generating puzzle.");
          yield;
          for (let col = 0; col < size; col++) {
            for (const direction of directions) {
              let canPlace = true;
              for (let index = 0; index < word.cleaned.length; index++) {
                const nextRow = row + direction.row * index;
                const nextCol = col + direction.col * index;
                if (
                  nextRow < 0 ||
                  nextRow >= size ||
                  nextCol < 0 ||
                  nextCol >= size ||
                  (grid[nextRow][nextCol] && grid[nextRow][nextCol] !== word.cleaned[index])
                ) {
                  canPlace = false;
                  break;
                }
              }
              if (canPlace) optionsForWord.push({ row, col, direction });
            }
          }
        }

        if (!optionsForWord.length) {
          success = false;
          break;
        }

        const selected = optionsForWord[Math.floor(random() * optionsForWord.length)];
        const cells = [];
        for (let index = 0; index < word.cleaned.length; index++) {
          const nextRow = selected.row + selected.direction.row * index;
          const nextCol = selected.col + selected.direction.col * index;
          grid[nextRow][nextCol] = word.cleaned[index];
          cells.push({ row: nextRow, col: nextCol });
        }
        placements.push(buildPlacementRecord(word, cells, `${word.id}-${selected.row}-${selected.col}`));
      }

      if (!success) continue;

      const fillerLetters = fillerLettersForLang(metadata?.sourceLang);
      for (let row = 0; row < size; row++) {
        for (let col = 0; col < size; col++) {
          if (!grid[row][col]) {
            grid[row][col] = fillerLetters[Math.floor(random() * fillerLetters.length)];
          }
        }
      }

      return {
        ...metadata,
        grid,
        placements,
        actualSize: grid.length,
        requestedSize,
        words,
        difficulty: difficultyKey,
      };
    }

    throw new Error("Error generating puzzle.");
  }

  function buildPuzzleData(words, requestedSize, difficultyKey, metadata, options = {}) {
    const steps = puzzleSteps(words, requestedSize, difficultyKey, metadata, options);
    let result;
    do { result = steps.next(); } while (!result.done);
    return result.value;
  }

  function yieldToBrowser() {
    // MessageChannel also works from file:// and is independent of the game clock.
    return new Promise(resolve => {
      const channel = new MessageChannel();
      channel.port1.onmessage = () => {
        channel.port1.close();
        channel.port2.close();
        resolve();
      };
      channel.port2.postMessage(null);
    });
  }

  async function buildPuzzleDataAsync(words, requestedSize, difficultyKey, metadata, options = {}) {
    const { cancelled = () => false, yieldTask = yieldToBrowser, now = () => performance.now() } = options;
    const steps = puzzleSteps(words, requestedSize, difficultyKey, metadata, options);
    await yieldTask();
    let sliceStart = now();
    while (true) {
      if (cancelled()) throw new Error("CANCELLED");
      const result = steps.next();
      if (result.done) return result.value;
      if (now() - sliceStart >= 8) {
        await yieldTask();
        sliceStart = now();
      }
    }
  }

  function buildPuzzleFromSnapshotData(words, config, metadata) {
    const grid = parseGridRows(config.gridRows);
    if (!grid || !Array.isArray(config.placementPaths) || config.placementPaths.length !== words.length) {
      throw new Error("invalid_snapshot");
    }

    const size = grid.length;
    const placements = config.placementPaths.map((rawPath, index) => {
      const word = words[index];
      const cells = parsePlacementCells(rawPath, word.cleaned.length, size);
      if (!cells) {
        throw new Error("invalid_snapshot");
      }

      const letters = cells.map(cell => grid[cell.row]?.[cell.col]).join("");
      if (letters !== word.cleaned) {
        throw new Error("invalid_snapshot");
      }

      return buildPlacementRecord(word, cells, `${word.id}-${index}-${cells[0].row}-${cells[0].col}`);
    });

    return {
      ...metadata,
      grid,
      placements,
      actualSize: grid.length,
      requestedSize: config.requestedSize,
      words,
      difficulty: config.difficulty,
    };
  }

  function encodeBase64(value) {
    if (typeof btoa === "function" && typeof TextEncoder === "function") {
      const bytes = new TextEncoder().encode(value);
      let binary = "";
      for (let offset = 0; offset < bytes.length; offset += 8192) {
        binary += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
      }
      return btoa(binary);
    }
    return Buffer.from(value, "utf8").toString("base64");
  }

  function decodeBase64(value) {
    if (typeof atob === "function" && typeof TextDecoder === "function") {
      return new TextDecoder().decode(Uint8Array.from(atob(value), char => char.charCodeAt(0)));
    }
    return Buffer.from(value, "base64").toString("utf8");
  }

  function encodePuzzleConfig(config) {
    const json = JSON.stringify({
      v: config.version ?? SHARED_PUZZLE_VERSION,
      t: config.title,
      w: config.words,
      d: config.difficulty,
      s: config.size,
      l: config.lang,
      tm: config.timer,
      h: config.hints,
      // Omit the default so existing links still match their saved progress keys.
      clues: config.definitionMode === true || undefined,
      f: config.formTemplate || "",
      g: config.gridRows,
      p: config.placementPaths,
    });
    if (new TextEncoder().encode(json).length > MAX_SHARED_BYTES) throw new Error("ACTIVITY_TOO_LARGE");
    return encodeBase64(json);
  }

  // The title follows the existing UI limit. Words, definitions and form URLs
  // remain intact inside the shared byte budget, preserving snapshot identity.
  const SHARED_TITLE_MAX = 60;
  function decodePuzzleConfig(encoded) {
    try {
      if (typeof encoded !== "string" || encoded.length > Math.ceil(MAX_SHARED_BYTES / 3) * 4) return null;
      const json = decodeBase64(encoded);
      if (new TextEncoder().encode(json).length > MAX_SHARED_BYTES) return null;
      const obj = JSON.parse(json);
      const requestedSize = normalizeSharedSize(obj.s);
      return {
        version: Number(obj.v) || 1,
        title: typeof obj.t === "string" ? obj.t.slice(0, SHARED_TITLE_MAX) : "",
        words: typeof obj.w === "string" ? obj.w : "",
        difficulty: SAMPLE_DIFFICULTIES.has(obj.d) ? obj.d : "easy",
        size: requestedSize,
        requestedSize,
        lang: SAMPLE_LANGS.includes(obj.l) ? obj.l : "ca",
        timer: Math.max(0, Number(obj.tm) || 0),
        hints: Math.max(-1, Number(obj.h) || 0),
        definitionMode: obj.clues === true,
        formTemplate: typeof obj.f === "string" ? obj.f : "",
        gridRows: Array.isArray(obj.g) ? obj.g : null,
        placementPaths: Array.isArray(obj.p) ? obj.p : null,
      };
    } catch {
      return null;
    }
  }

  // Allowed form hosts. Keeps the feature scoped to Google Forms so a shared
  // puzzle link can't silently redirect student names/scores to a phishing
  // endpoint. Add new domains here only after verifying they're first-party
  // form services the user explicitly asked for.
  const ALLOWED_FORM_HOSTS = new Set(["docs.google.com", "forms.gle"]);

  function parseFormEntries(templateUrl) {
    try {
      const url = new URL(templateUrl);
      if (url.protocol !== "https:") return null;
      if (!ALLOWED_FORM_HOSTS.has(url.hostname)) return null;
      const entries = [...new Set([...url.searchParams.keys()].filter(key => /^entry\.\d+$/.test(key)))];
      if (!entries.length) return null;
      return { baseUrl: url.origin + url.pathname, entries };
    } catch {
      return null;
    }
  }

  function parseResultForm(templateUrl) {
    const parsed = parseFormEntries(templateUrl);
    // Existing three-question forms can still receive the score in the third field.
    return parsed && parsed.entries.length >= 3 ? parsed : null;
  }

  function shareableFormTemplate(templateUrl) {
    const parsed = templateUrl && parseResultForm(templateUrl);
    if (!parsed) return "";
    const url = new URL(parsed.baseUrl);
    for (const entry of parsed.entries.slice(0, 4)) url.searchParams.set(entry, "");
    return url.href;
  }

  function buildFormSubmitUrl(parsed, nom, cognoms, resultat, puzzle) {
    const url = new URL(parsed.baseUrl);
    const values = [nom, cognoms, resultat, puzzle];
    parsed.entries.forEach((entry, index) => {
      if (values[index] !== undefined) {
        url.searchParams.set(entry, values[index]);
      }
    });
    return url.toString();
  }

  return Object.freeze({
    LETTERS,
    MAX_GENERATION_ATTEMPTS,
    MAX_GENERATION_MS,
    MAX_GRID_SIZE,
    MAX_WORDS,
    MIN_SAMPLE_WORDS,
    SAMPLE_LANGS,
    SAMPLE_DIFFICULTIES,
    SAMPLE_SIZES,
    SHARED_PUZZLE_VERSION,
    MAX_SHARED_BYTES,
    MAX_DEFINITION_LENGTH,
    createEmptyCustomSamples,
    normalizeWord,
    splitWordEntries,
    getDefinitionOverflows,
    parseWords,
    serializeWords,
    wordListText,
    countValidWords,
    normalizeSharedSize,
    sameCell,
    buildPlacementRecord,
    serializeGridRows,
    parseGridRows,
    serializePlacementCells,
    parsePlacementCells,
    calculateAutoSize,
    buildEmptyGrid,
    buildPuzzleData,
    buildPuzzleDataAsync,
    buildPuzzleFromSnapshotData,
    encodePuzzleConfig,
    decodePuzzleConfig,
    parseFormEntries,
    parseResultForm,
    shareableFormTemplate,
    buildFormSubmitUrl,
  });
});
