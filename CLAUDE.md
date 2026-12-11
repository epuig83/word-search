# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Running the App

No build step — open `index.html` directly in a browser or serve with:

```bash
python3 -m http.server 8000
# then open http://localhost:8000
```

## Scripts

```bash
pnpm test            # unit + E2E
pnpm lint            # ESLint static analysis
pnpm test:unit       # node --test tests/unit/*.test.js
pnpm test:e2e        # playwright test (uses scripts/static-server.js on :4173)
pnpm test:e2e:headed # E2E headed
pnpm build:offline  # regenerate content hashes after runtime edits (after build:locales when needed)
pnpm check:offline  # verify the checked-in offline manifest
```

Runtime dependency: only `canvas-confetti` (vendored under `vendor/`). ESLint, Playwright, and Axe are development-only quality tooling.

## Architecture

Single-page app. Files loaded in strict order by `index.html` (all with `defer`):

| Order | File | Exposes | Responsibility |
|------:|------|---------|----------------|
| 1 | `data.js` | `WORD_SEARCH_DATA` | Vocabulary library + built-in puzzle templates + definitions (ca/es/en) |
| 2 | `i18n.js` | `WORD_SEARCH_I18N` | UI, privacy, and metadata strings for ca/es/en; frozen at runtime |
| 3 | `core.js` | `WORD_SEARCH_CORE` | Puzzle generation, word normalization, URL encode/decode |
| 4 | `app-helpers.js` | `WORD_SEARCH_APP_HELPERS` | Formatters, `buildSelectionPath`, sample sanitization, share-URL fallback |
| 5 | `app-storage.js` | `WORD_SEARCH_APP_STORAGE` | `localStorage` wrapper for PIN, samples, language, progress, theme, and contrast |
| 6 | `app-modal.js` | `WORD_SEARCH_APP_MODAL` | `createModalController` — open/close, focus trap |
| 7 | `app-board.js` | `WORD_SEARCH_APP_BOARD` | `createBoardController` — accessible grid/list render, selection, hints, confetti |
| 8 | `app-teacher.js` | `WORD_SEARCH_APP_TEACHER` | `createTeacherController` — teacher form, vocabulary library, sample CRUD |
| 9 | `app-session.js` | `WORD_SEARCH_APP_SESSION` | `createSessionController` — ARIA tabs, PIN modal, student session, event binding |
| 10 | `app-offline.js` | `WORD_SEARCH_APP_OFFLINE` | Offline readiness and waiting-update status |
| 11 | `app-print.js` | `WORD_SEARCH_APP_PRINT` | Bounded variant generation, preview and isolated batch printing |
| 12 | `vendor/canvas-confetti.browser.js` | `globalThis.confetti` | Celebration animation |
| 13 | `app.js` | (IIFE, no export) | Orchestrator: wires controllers, owns `state`, localized metadata, sharing, and timer |

Modules use a UMD-style factory so they can also be `require()`-ed from Node for unit tests. Each `app-*.js` exports a `create*Controller(deps)` factory; `app.js` instantiates them and passes shared state/DOM refs.

### State

All mutable state lives in a single `state` object in `app.js`. It includes `puzzle`, found word/placement sets, colors, mode, active tab, custom samples, teacher PIN, visual preferences, timer fields, hints, student name, focused cell, and input mode. Transient board marks (`boardFlash`, `wrongCells`, `hintCell`) also live here because both render paths rewrite every cell's `className` — a class added with `classList.add` is wiped by the next render. Puzzle-specific state is reset by `resetPuzzleProgress()`.

### Puzzle Generation (`core.js`)

`buildPuzzleData` and `buildPuzzleDataAsync` consume the same randomized placement iterator, bounded by 180 attempts, 1500 ms and 60 words. The synchronous API remains available for pure callers; activity creation and printable variants use the async API, yielding after roughly 8 ms and checking cancellation between grid rows. The default yield uses `MessageChannel`, including from `file://`. Directions remain easy: →↓, medium: + ↘, hard: all 8. `WORD_TOO_LONG` identifies an oversized word; other placement failures use `msg_puzzle_error`. Generation disables competing submissions and validates the full candidate before replacing the current activity.

### Word Selection (`app-board.js`)

Drag or two-tap: `buildSelectionPath` (in `app-helpers.js`) interpolates a straight/diagonal line between two cells; `checkMatch` (in `app-board.js`) matches the selected letters to an unfound word, preferring forward then reverse. Any occurrence counts once. `state.foundWordPaths` stores the selected cells without changing the original placements used for hints, answer keys and share identity. A miss sets `state.boardFlash` and `state.wrongCells`. Pointer events are used for mouse+touch+pen.

### Persistence

`createWorkspaceStorage` guards draft, activity, progress and custom-example writes/removals against the exact records last read by that tab, plus an additive `word-search-workspace-revision-v1` token. Existing records need no migration. A mismatch detected before a write or through a storage event pauses the stale tab, cancels generation, makes its main UI inert and offers an explicit reload of the saved work. Custom-example persistence must use this wrapper too, including async import continuations and delayed deletion/undo. Startup restoration must not delete progress. Unavailable storage still uses the existing save-error feedback.

- `word-search-custom-samples-v1` keeps the original per-language storage. The teacher selector lists worksheets from every language together and identifies their vocabulary language from the validated snapshot. Templates stay in the current menu language. Worksheet replacement matches the normalized title and vocabulary language.
- `word-search-teacher-pin-v1` — teacher PIN. Fallback: `"1234"`.
- `word-search-theme-v1` — student-picked visual theme (`pergami`/`ocea`/`bosc`/`espai`). Fallback: `"pergami"`. Themes only retint palette vars; high-contrast mode overrides them.
- `word-search-progress-v1` — single most-recent student progress record `{ key, foundWordIds[], foundWordPaths, timerSecondsLeft, timerRemainingMs, elapsedSeconds, timerExpired, hintsRemaining, started, hintStages, selectedHintWordId, visibleHintLevel, boardDefinitionWordId }`. `boardDefinitionWordId` restores the pupil's chosen definition above the grid. `foundWordPaths` maps word IDs to serialized cell paths, validated against geometry and letters on restoration; invalid entries fall back to original placements. `elapsedSeconds` is play time on every board, timed or not: `startTimer`/`stopTimer` open and close a wall-clock stretch, and `playElapsedSeconds()` reads it. `key` is `puzzleProgressKey()` (the share config and snapshot, with example form values removed). Older keys with prefilled values also match the same board and question IDs. `tryLoadPuzzle()` restores matching progress; the start overlay offers Continue or New pupil. Reset clears progress, selected paths and result-submission identity.
- `word-search-draft-v1` stores the incomplete teacher form, settings, interface language and vocabulary language. Older activities recover their vocabulary language from the board snapshot. Drafts are saved automatically from typed and programmatic edits and exclude pupil names and the teacher PIN.
- `word-search-activity-v1` — latest puzzle snapshot, the form used to generate it, and the last active tab. Normal visits restore it without regenerating the board. Explicit shared URLs take precedence; editing or regenerating locally removes the old shared URL parameter so reloads recover the draft.
- `state.generatedForm` tracks the generated activity separately from the draft. Pending changes block opening/sharing/printing until regenerated or reverted. `state.formTemplate` belongs to the generated activity, not the live input.
- `state.hintStages` tracks the highest revealed clue per word (1 = first letter, 2 = direction). New clues consume limited hints; repeats are free. There is no cooldown. Reload restores the selected word and the visible clue level from its validated placement. Hiding the clue saves level zero. Older records retain their earned stages. The board offers the direction without reopening the picker.
- `state.learningPause` suspends both clocks while the pupil reads a definition, chooses a hint, or decides whether to finish for today. It records whether play was running and retains the remaining milliseconds. Dismissing a dialog resumes the same active, unfinished activity and preserves a manual pause.
- Teacher preview and pupil review render the original grid from its stored placements. A completed game offers up to two definitions. Expiry and early finish both offer all missed words with their exact paths, ranked by the highest hint stage used and then by activity order. Closing the review returns focus to the button that opened it.
- Choosing to finish early persists `finishedEarly` in the progress record. The result freezes both clocks, permits optional submission and shows the remaining words. A new pupil or replay clears the flag. Older records default to active play unless completed or expired.
- A saved worksheet can carry a `printBatch` with the selected count, answer-key preference and B–D grids and paths. Model A is the worksheet snapshot. `restorePrintBatch` checks each model against A's vocabulary, size and difficulty. Keep variants out of share links, draft, activity and progress records. Preparing a batch extends an exact saved board through workspace storage. Unsaved batches remain in the print controller until reload or an activity change. The isolated print container uses SVG outlines for the answer keys.
- Keyboard completion focuses the result region. The feedback beside the send button is transient and resets for each pupil. Reconnecting updates the prompt and leaves submission to the pupil.

### URL Sharing

Encoded JSON has a shared 64 KiB UTF-8 byte limit on encode and decode. Words and definitions stay intact. Shared Google Forms URLs carry the base address and up to four distinct numeric question IDs with empty values. Local teacher forms keep their prefilled examples. Entries older than the current four-question format may submit a score if they have a third question. Oversized candidates fail before replacing the current board. `serializeWords` is the common text serializer for saved/imported examples and shared activity identity.

Full puzzle config is base64-encoded into a `#p=` fragment (`encodePuzzleConfig`/`decodePuzzleConfig` in `core.js`). Version 3 distinguishes Ç from C. Earlier snapshots retain their original letters, word IDs and v2 progress keys. `readSharedPuzzleParam` reads fragments first and falls back to existing `?p=` links; an empty or invalid fragment still takes precedence. `clearSharedPuzzleParams` clears both forms after editing/regeneration or conflict reload. A new shared fragment on the current page reloads through the normal startup path. Every link carries its grid snapshot (`gridRows` + `placementPaths`); links without one are rejected. Loaded at startup by `tryLoadPuzzle()`; on decode failure, rolls back to previous state and shows `msg_link_error`. Teacher definitions travel inside the words text as `word: definition` lines (`splitWordEntries` in `core.js` is the only word splitter), so links, drafts, samples and progress keys need no extra field. Public language variants use generated `es.html` and `en.html` pages with localized server-rendered metadata; shared puzzle URLs keep their embedded language.

Definitions have a 160-character limit. `getDefinitionOverflows` uses the splitter's original lengths before its defensive cap. The teacher form reports word/length/limit and blocks generation and sample saving; imports validate before sanitization and reject the entire file on overflow. Draft text stays intact.

### i18n

HTML elements use `data-t="key"` attributes. `updateLanguage()` walks all such elements and replaces their text content with the current language's string from `WORD_SEARCH_I18N`; it also updates canonical, Open Graph, Twitter, and JSON-LD metadata. Strings may contain `{placeholder}` tokens (e.g., `{word}`, `{row}`).

## Tests

- **Unit** (`tests/unit/`): `node --test` on `core`, `core-edge`, `app-storage`, `app-logic`, `app-modal`, `app-session`, `i18n`, `data`.
- **E2E** (`tests/e2e/`): Playwright Chrome and WebKit on student flow, sharing/forms, responsive target sizes, file-protocol compatibility, and Axe accessibility states. `classroom-tools.spec.js` covers teacher definitions, play time in results, Listen (stubbed `speechSynthesis`) and full screen. PDF and service-worker tests are Chromium-only. Static server at `scripts/static-server.js` on `:4173`; update tests use isolated in-memory release servers.
- **Tablet**: `ipad-webkit` runs `tablet.spec.js` with an iPad profile, tap input and portrait/landscape viewports. This is emulation; native Safari keyboard, physical dragging and system printing still require the [physical iPad check](docs/ipad-classroom-check.md).

### Offline Releases

Shared accent activities use `accents.html#p=…`. The entry page checks the loaded `core.js` before navigating to the activity. An older worker passes the new entry files through to the network while serving its installed core. Keep the update instructions independent of the installed translation bundle. Both entry files must be cached for subsequent offline visits.

`scripts/generate-offline-manifest.js` owns the shell asset list and generates `offline-manifest.js` with SHA-256 integrity per file and a revision that also includes `sw.js`. The worker verifies downloads before installing a revision-specific cache, then serves only that revision. It neither skips waiting nor claims already loaded pages. Updates activate after every controlled tab closes. Register with `updateViaCache: "none"` so imported manifests are checked too. Cleanup preserves caches outside this app's scoped prefix, except its known `word-search-vN` legacy caches. Never return arbitrary network versions for a cached shell file or replace the active cache during revalidation.

`OFFLINE_STATUS` requests use a transferred message port. The active worker returns `{ revision, complete }` after checking the presence of all its cached assets. Automatic status checks are read-only. An explicit retry sends `repair: true` to verify and restore only missing assets before checking the active cache again. The panel treats missing files, inaccessible caches and a three-second timeout (including legacy workers) as unconfirmed. A waiting update is an independent notice; a failed candidate must not turn a complete active release into an error.

## Key Constraints

- No external runtime dependencies beyond the vendored `canvas-confetti`; the app must work offline from `file://`.
- `index.html` is the source for generated `es.html`/`en.html`; run `pnpm build:locales` after changing shared markup and `pnpm check:locales` to verify synchronization.
- **i18n invariant:** the three language blocks in `i18n.js` must have the **same set of keys** for `es`/`ca`/`en`. Verify with:
  ```bash
  node -e "require('./i18n.js'); for (const [lang, values] of Object.entries(globalThis.WORD_SEARCH_I18N)) console.log(lang, Object.keys(values).length)"
  ```
- Default word normalization in `core.js` uppercases letters, removes vowel accents and preserves Ñ and Ç. Optional accent practice uses v4 snapshots and preserves accented vowels in word IDs, grid cells and progress. Ordinary boards still use v3. The word list retains the teacher's spelling.
- Module load order matters: controllers depend on earlier modules being present (see table above).
