const test = require("node:test");
const assert = require("node:assert/strict");

const core = require("../../core.js");

function lettersForPlacement(grid, placement) {
  return placement.cells.map(cell => grid[cell.row][cell.col]).join("");
}

test("normalizeWord spells out ligatures instead of dropping them", () => {
  assert.equal(core.normalizeWord("œuf"), "OEUF");
  assert.equal(core.normalizeWord("Æsir"), "AESIR");
});

test("normalizeWord removes vowel accents and keeps Ñ and Ç", () => {
  assert.equal(core.normalizeWord("cañón-áéíóú ç"), "CAÑONAEIOUÇ");
  assert.equal(core.normalizeWord("brac\u0327"), "BRAÇ");
});

test("accent practice distinguishes word pairs and keeps one cell per composed vowel", () => {
  const text = "mes\nmés\nme\u0301s\nte\nté\nraïm\npingüino\nplaça\naño";
  assert.deepEqual(core.parseWords(text).words.map(word => word.id),
    ["MES", "TE", "RAIM", "PINGUINO", "PLAÇA", "AÑO"]);
  const strict = core.spellingVersion(true);
  const words = core.parseWords(text, strict).words;
  assert.deepEqual(words.map(word => word.id), ["MES", "MÉS", "TE", "TÉ", "RAÏM", "PINGÜINO", "PLAÇA", "AÑO"]);
  const board = core.buildPuzzleData(words, "10", "medium", { sourceLang: "ca" });
  const config = core.decodePuzzleConfig(core.encodePuzzleConfig({
    version: strict, words: core.serializeWords(words), difficulty: board.difficulty, size: "10", lang: "ca",
    gridRows: core.serializeGridRows(board.grid), placementPaths: board.placements.map(p => core.serializePlacementCells(p.cells)),
  }));
  const restored = core.restorePuzzleSnapshot(config);
  assert.equal(restored.keepAccents, true);
  assert.equal(restored.shareVersion, strict);
  assert.deepEqual(restored.grid, board.grid);
  assert.deepEqual(restored.words, words);
  assert.throws(() => core.restorePuzzleSnapshot({ ...config, gridRows: config.gridRows.map(row => row.replaceAll("É", "E")) }), /invalid_snapshot/);
});

test("search directions cover the paths in an older sheet even when its difficulty is mislabeled", () => {
  const config = { version: 3, difficulty: "easy", words: "sol", gridRows: ["SXX", "XOX", "XXL"], placementPaths: ["0.0,1.1,2.2"] };
  assert.equal(core.restorePuzzleSnapshot(config).directionLevel, "medium");
  assert.equal(core.restorePuzzleSnapshot({ ...config, words: "los", placementPaths: ["2.2,1.1,0.0"] }).directionLevel, "hard");
});

test("medium and hard accent practice use spare cells for the vowels in the answers", () => {
  const words = core.parseWords("te\nté\nraïm\npingüino", core.spellingVersion(true)).words;
  for (const difficulty of ["easy", "medium", "hard"]) {
    for (const keepAccents of [true, false]) {
      const board = core.buildPuzzleData(words, "10", difficulty, { sourceLang: "es", keepAccents }, { random: () => 0 });
      const targets = new Set(board.placements.flatMap(p => p.cells.map(({ row, col }) => row * 10 + col)));
      const accents = board.grid.flat().filter((letter, index) => !targets.has(index) && /[^A-ZÑÇ]/u.test(letter));
      assert.deepEqual(accents.sort(), keepAccents && difficulty !== "easy" ? ["É", "Ï", "Ü"] : []);
      for (const placement of board.placements) assert.equal(lettersForPlacement(board.grid, placement), placement.wordId);
    }
  }
  const full = core.parseWords("téx\nàbc\nïud", core.spellingVersion(true)).words;
  const board = core.buildPuzzleData(full, "3", "hard", { keepAccents: true }, { random: () => 0 });
  assert.equal(board.grid.flat().length, 9);
  for (const placement of board.placements) assert.equal(lettersForPlacement(board.grid, placement), placement.wordId);
});

test("cedillas distinguish words on new boards and keep their old IDs on earlier boards", () => {
  const text = "plaça\nplaca\nplac\u0327a\nbraç";
  const current = core.decodePuzzleConfig(core.encodePuzzleConfig({ words: text }));
  assert.deepEqual(core.parseWords(text, current.version).words.map(word => word.id), ["PLAÇA", "PLACA", "BRAÇ"]);
  assert.deepEqual(core.parseWords(text, 2).words.map(word => word.id), ["PLACA", "BRAC"]);
});

test("parseWords deduplicates normalized words and ignores short entries", () => {
  const parsed = core.parseWords("avió\navio\nsol\nso\ns\nsol");
  assert.deepEqual(parsed.words.map(word => word.cleaned), ["AVIO", "SOL", "SO"]);
  assert.deepEqual(parsed.words.map(word => word.display), ["avió", "sol", "so"]);
});

test("normalizeSharedSize accepts valid numeric sizes and rejects invalid ones", () => {
  assert.equal(core.normalizeSharedSize("14"), "14");
  assert.equal(core.normalizeSharedSize(9), "9");
  assert.equal(core.normalizeSharedSize(2), "auto");
  assert.equal(core.normalizeSharedSize(40), "auto");
});

test("buildPuzzleData creates a solvable puzzle with matching placements", () => {
  const words = core.parseWords("balena\ndofi\npeix").words;
  const puzzle = core.buildPuzzleData(words, "10", "medium", { title: "Mar" }, { random: () => 0 });

  assert.equal(puzzle.actualSize, 10);
  assert.equal(puzzle.placements.length, words.length);
  for (const placement of puzzle.placements) {
    const word = words.find(candidate => candidate.id === placement.wordId);
    assert.ok(word);
    assert.equal(lettersForPlacement(puzzle.grid, placement), word.cleaned);
  }
});

test("Catalan and English exclude Ñ filler while Spanish and supplied words retain it", () => {
  // random() => 0.53 maps to index 14 ("Ñ") in the 27-letter Spanish alphabet
  // and index 13 ("N") in the 26-letter English one, so the fill differs by lang.
  const enWords = core.parseWords("cat\ndog\nfish").words;
  const enPuzzle = core.buildPuzzleData(enWords, "10", "easy", { sourceLang: "en" }, { random: () => 0.53 });
  assert.ok(!enPuzzle.grid.flat().includes("Ñ"), "English grid must not contain Ñ filler");

  const esWords = core.parseWords("casa\nsol\nmar").words;
  const esPuzzle = core.buildPuzzleData(esWords, "10", "easy", { sourceLang: "es" }, { random: () => 0.53 });
  assert.ok(esPuzzle.grid.flat().includes("Ñ"), "Spanish grid filler may contain Ñ");
  const caPuzzle = core.buildPuzzleData(core.parseWords("os\ngat\ngos").words, "8", "easy", { sourceLang: "ca" }, { random: () => 0.53 });
  assert.ok(!caPuzzle.grid.flat().includes("Ñ"), "Catalan grid must not contain Ñ filler");
  const supplied = core.buildPuzzleData(core.parseWords("niño").words, "8", "easy", { sourceLang: "ca" }, { random: () => 0 });
  assert.equal(lettersForPlacement(supplied.grid, supplied.placements[0]), "NIÑO");
});

test("two-letter words survive placement and shared snapshot roundtrips", () => {
  const words = core.parseWords("os\ngat\ngos\no\nOS").words;
  assert.deepEqual(words.map(word => word.id), ["OS", "GAT", "GOS"]);
  const original = core.buildPuzzleData(words, "8", "easy", { sourceLang: "ca" });
  const config = core.decodePuzzleConfig(core.encodePuzzleConfig({
    version: 2, title: "Animals", words: "os\ngat\ngos", size: "8", difficulty: "easy",
    lang: "ca", timer: 0, hints: -1, gridRows: core.serializeGridRows(original.grid),
    placementPaths: original.placements.map(p => core.serializePlacementCells(p.cells)),
  }));
  assert.equal(config.size, "8");
  const rebuilt = core.buildPuzzleFromSnapshotData(core.parseWords(config.words).words, config, {});
  assert.deepEqual(rebuilt.grid, original.grid);
  assert.equal(lettersForPlacement(rebuilt.grid, rebuilt.placements[0]), "OS");
});

test("existing snapshots retain their original filler letters", () => {
  const words = core.parseWords("gat\ngos\nllop").words;
  const original = core.buildPuzzleData(words, "10", "easy", { sourceLang: "es" }, { random: () => 0.53 });
  const rebuilt = core.buildPuzzleFromSnapshotData(words, {
    requestedSize: "10", difficulty: "easy", gridRows: core.serializeGridRows(original.grid),
    placementPaths: original.placements.map(p => core.serializePlacementCells(p.cells)),
  }, { sourceLang: "ca" });
  assert.deepEqual(rebuilt.grid, original.grid);
  assert.ok(rebuilt.grid.flat().includes("Ñ"));
});

test("snapshot serialization roundtrip rebuilds the same puzzle", () => {
  const words = core.parseWords("balena\ndofi\npeix").words;
  const original = core.buildPuzzleData(words, "10", "hard", { title: "Mar" }, { random: () => 0 });
  const rebuilt = core.buildPuzzleFromSnapshotData(words, {
    requestedSize: "10",
    difficulty: "hard",
    gridRows: core.serializeGridRows(original.grid),
    placementPaths: original.placements.map(placement => core.serializePlacementCells(placement.cells)),
  }, { title: "Mar" });

  assert.deepEqual(rebuilt.grid, original.grid);
  assert.equal(rebuilt.actualSize, original.actualSize);
  assert.equal(rebuilt.placements.length, original.placements.length);
});

test("encodePuzzleConfig and decodePuzzleConfig preserve shared puzzle data", () => {
  const encoded = core.encodePuzzleConfig({
    version: core.SHARED_PUZZLE_VERSION,
    title: "Animals del mar",
    words: "balena\ndofi\npeix",
    difficulty: "medium",
    size: "12",
    lang: "ca",
    timer: 300,
    hints: 3,
    formTemplate: "https://example.com/form",
    gridRows: ["ABC", "DEF", "GHI"],
    placementPaths: ["0.0,0.1,0.2"],
  });

  assert.deepEqual(core.decodePuzzleConfig(encoded), {
    version: core.SHARED_PUZZLE_VERSION,
    title: "Animals del mar",
    words: "balena\ndofi\npeix",
    difficulty: "medium",
    size: "12",
    requestedSize: "12",
    lang: "ca",
    timer: 300,
    hints: 3,
    definitionMode: false,
    formTemplate: "https://example.com/form",
    gridRows: ["ABC", "DEF", "GHI"],
    placementPaths: ["0.0,0.1,0.2"],
  });
});

test("definition mode gets its own progress key and ordinary boards keep their original keys", () => {
  const legacy = Buffer.from(JSON.stringify({ v: 3, w: "sol: Luz", f: "" })).toString("base64");
  const words = { words: "sol: Luz" };
  assert.equal(core.encodePuzzleConfig({ ...words, definitionMode: false }), legacy);
  assert.equal(core.decodePuzzleConfig(legacy).definitionMode, false);
  const clues = core.encodePuzzleConfig({ ...words, definitionMode: true });
  assert.notEqual(clues, legacy);
  assert.equal(core.decodePuzzleConfig(clues).definitionMode, true);
});

test("decodePuzzleConfig returns null for invalid payloads", () => {
  assert.equal(core.decodePuzzleConfig("not-base64"), null);
});

test("decodePuzzleConfig clamps negative timer to 0 and negative hints to -1", () => {
  const encoded = core.encodePuzzleConfig({
    version: core.SHARED_PUZZLE_VERSION,
    title: "t",
    words: "w",
    difficulty: "easy",
    size: "10",
    lang: "ca",
    timer: -30,
    hints: -5,
    formTemplate: "",
    gridRows: null,
    placementPaths: null,
  });
  const decoded = core.decodePuzzleConfig(encoded);
  assert.equal(decoded.timer, 0, "negative timer must clamp to 0");
  assert.equal(decoded.hints, -1, "hints below -1 must clamp to -1 (unlimited)");
});

test("decodePuzzleConfig preserves hints: -1 sentinel (unlimited)", () => {
  const encoded = core.encodePuzzleConfig({
    version: core.SHARED_PUZZLE_VERSION,
    title: "t",
    words: "w",
    difficulty: "easy",
    size: "10",
    lang: "ca",
    timer: 0,
    hints: -1,
    formTemplate: "",
    gridRows: null,
    placementPaths: null,
  });
  assert.equal(core.decodePuzzleConfig(encoded).hints, -1);
});

test("parseGridRows rejects inconsistent grid sizes", () => {
  assert.equal(core.parseGridRows(["ABCD", "EFGH", "IJK"]), null);
});

test("buildPuzzleFromSnapshotData rejects corrupted snapshot data", () => {
  const words = core.parseWords("balena\ndofi\npeix").words;

  assert.throws(() => {
    core.buildPuzzleFromSnapshotData(words, {
      requestedSize: "10",
      difficulty: "easy",
      gridRows: ["ABC", "DEF", "GHI"],
      placementPaths: ["0.0,0.1,0.2"],
    }, { title: "Broken" });
  }, /invalid_snapshot/);
});

test("parseFormEntries and buildFormSubmitUrl preserve the expected fields", () => {
  const parsed = core.parseFormEntries("https://docs.google.com/forms/d/e/test/viewform?entry.10=Nom&entry.20=Cognoms&entry.30=Resultat&entry.40=Tema");
  assert.deepEqual(parsed, {
    baseUrl: "https://docs.google.com/forms/d/e/test/viewform",
    entries: ["entry.10", "entry.20", "entry.30", "entry.40"],
  });

  const submitUrl = core.buildFormSubmitUrl(parsed, "Ada", "Lovelace", "4/4", "Animals del mar");
  const url = new URL(submitUrl);
  assert.equal(url.searchParams.get("entry.10"), "Ada");
  assert.equal(url.searchParams.get("entry.20"), "Lovelace");
  assert.equal(url.searchParams.get("entry.30"), "4/4");
  assert.equal(url.searchParams.get("entry.40"), "Animals del mar");
});

test("parseFormEntries rejects non-allowed hosts to block redirect-based phishing", () => {
  assert.equal(core.parseFormEntries("https://evil.example.com/collect?entry.1=x"), null);
  assert.equal(core.parseFormEntries("https://docs-google.com/forms/d/x?entry.1=x"), null);
  assert.equal(core.parseFormEntries("http://docs.google.com/forms/d/x?entry.1=x"), null, "rejects plain http");
  assert.ok(core.parseFormEntries("https://forms.gle/short-link?entry.1=x"));
  assert.ok(core.parseFormEntries("https://docs.google.com/forms/d/x/viewform?entry.1=x"));
});

test("parseFormEntries rejects allowed host without entry.* params", () => {
  assert.equal(core.parseFormEntries("https://docs.google.com/forms/d/x/viewform"), null);
});

test("result forms require distinct question IDs and share only the fields used by the activity", () => {
  const base = "https://docs.google.com/forms/d/e/test/viewform";
  assert.equal(core.parseResultForm(base + "?entry.1=a&entry.2=b&entry.2=c&entry.other=z"), null);
  const legacy = base + "?entry.9=name&entry.2=surname&entry.3=score";
  assert.equal(core.parseResultForm(legacy).entries.length, 3);
  assert.equal(core.shareableFormTemplate(legacy + "&entry.4=topic&entry.5=unused&other=value#note"),
    base + "?entry.9=&entry.2=&entry.3=&entry.4=");
});

test("decodePuzzleConfig keeps long words and form URLs intact within the byte budget", () => {
  const longTitle = "A".repeat(500);
  const longWords = "palabra\n".repeat(1000);
  const longForm = "https://docs.google.com/forms/d/" + "z".repeat(1000) + "?entry.1=x";
  const encoded = core.encodePuzzleConfig({
    version: core.SHARED_PUZZLE_VERSION,
    title: longTitle,
    words: longWords,
    difficulty: "easy",
    size: "auto",
    lang: "ca",
    timer: 0,
    hints: 0,
    formTemplate: longForm,
  });
  const decoded = core.decodePuzzleConfig(encoded);
  assert.ok(decoded.title.length <= 60, `title ${decoded.title.length} > 60`);
  assert.equal(decoded.words, longWords);
  assert.equal(decoded.formTemplate, longForm);
});
