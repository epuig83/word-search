# Word Search Generator for Primary School

Small dependency-free web app for creating word search activities for primary school students.

## Usage

1. Open `index.html` in the laptop browser.
2. Enter a topic and a list of words. The vocabulary library starts folded on phones. In its search field, press Enter to focus the first available result, then Enter again to add it.
3. Click `Create and review activity`, check the `Activity ready` summary, then open the student area, share, or print.
4. Students can solve the puzzle with mouse, touch, or keyboard (`arrow keys` + `Enter`; `H` opens the hint picker while focus is inside the grid).
5. On phones, the timer, pause, and hint controls have their own row above the word list.

New activities start with the **First steps** preset: an 8×8 grid, words running right or down, no timer, and unlimited hints. Each language includes a six-animal example for getting started. Changing presets keeps the vocabulary you have entered; words can be as short as two letters.

New boards keep Ç and Ñ in words, so a class can search for both `plaça` and `placa`. For spelling practice, select **Keep accent marks** below the word list. Pupils can then find `mes` and `més` or `te` and `té` separately. On medium and hard boards, spare cells also contain examples of the accented vowels in the answers. The board and printed worksheets show which directions to search.

Before using accent practice for the first time, open the teacher’s shared link online on each classroom device. An older installation needs a connection to download the update page. If it asks you to update, finish any current activity, close all app tabs and windows, then reopen the same link. Once the new version is ready for offline use, the links also work without a connection.

Select **Play from definitions** below the word list to let pupils work out each word before finding it. For example, enter `sun: The star that gives us light`. The app uses the library definition for words you leave without one and lists any that still need a clue. Pupils see the answer beside its definition once they find it. Shared boards and printed worksheets use the same clues. The printed answer key pairs each clue with its word.

## Editable Data

- Built-in vocabulary and guided examples live in `data.js`.
- Translated UI copy lives in `i18n.js`.
- Pure puzzle generation and sharing logic lives in `core.js`.
- Shared app-side helpers live in `app-helpers.js`.
- Browser storage and modal helpers live in `app-storage.js` and `app-modal.js`.
- Offline readiness and printable batches live in `app-offline.js` and `app-print.js`.
- Board rendering and interaction logic lives in `app-board.js`.
- Teacher examples, saved samples, and library interactions live in `app-teacher.js`.
- Student session, tab switching, and modal flows live in `app-session.js`.
- DOM behavior and app interaction logic live in `app.js`.

## Saved Worksheets and Examples

After reviewing a board, choose **Save this worksheet**. **My worksheets** shows every saved board in this browser, with its vocabulary language beside the title. Open one from any interface language to print the identical letters and answer key. When editing it, **Vocabulary language** keeps the word library, dictionary and worksheet in the chosen language even if you switch menus or reload the draft. A worksheet and an example can share a title. The JSON backup includes both, so a saved worksheet can be reprinted on another computer.

- **Save example** stores a reusable template in the browser.
- You can save an example with two or more distinct words. Custom examples are stored in the laptop browser with `localStorage`.
- That means they stay available after refreshing the page on the same computer.
- To move them to another laptop, use `Export JSON` and `Import JSON`. The backup includes the prefilled Google Forms examples saved by the teacher.
- Titles retain numbers, punctuation, accents and word boundaries: `Tema 1` and `Tema 2` are separate examples. Equivalent titles ignore case and extra spaces; replacing one keeps its existing identifier. If a new example uses a deleted title, Undo lets the teacher choose which version to keep.
- Teacher definitions are retained when saving, reopening, exporting and importing examples, including definitions containing commas. Existing examples with plain words remain compatible.

## Classroom Flow

- The creation form saves edits automatically in this browser. If a pupil opens a shared board while the teacher has an unfinished draft, returning through the normal app address restores the draft when the teacher opens the panel. Reloading restores the last activity with its exact board, timer, progress, and hint usage; student names are not saved.
- The browser keeps one current activity. If another tab changes the draft, activity, pupil progress or saved examples, an older tab pauses and offers **Load the saved work**. Its content stays in memory until that action replaces it; closing it cannot overwrite the newer work. The check also runs before writes and resets, including an import already being read or a pending example deletion when a tab closes.
- Editing a generated activity shows a pending-changes message and disables opening, sharing, and printing. The browser's own print command shows the same notice. Creating the edited activity or reverting the edits makes the worksheet available again.
- Local activities reopen in the chosen interface language. The vocabulary keeps its original dictionary and pronunciation language when you change the size or play mode. Saved examples retain that language too.
- A saved game offers **Continue** or **New pupil: start fresh**. Starting fresh keeps the same puzzle and resets the score, timer, hints, and any result-submission name. Completed and expired games can also be reviewed or restarted.
- Opening a different shared link lets you preview it without losing a saved game. Return to the usual app address or the original link to resume. If the game is unfinished, pressing **Start** on the new board shows the original title and word count and asks before replacing it.
- The teacher gets the same warning when generating a replacement board, opening a different worksheet or loading an example. **Cancel** has keyboard focus. Opening the exact saved worksheet again keeps the pupil’s progress.
- In **Play from definitions**, open a clue and choose **Find on the board**. The definition stays above the grid, and the keyboard returns to the current cell. This action is free and works with hints switched off. Continuing a saved game restores the chosen definition.
- Choosing *orange* from **Colours** adds the clue about mixing paints. Choosing it from **Fruits** gives the clue about the fruit. The same applies to *taronja* and *naranja*. The teacher can edit a category clue in the word list, and it travels with the shared and printed activity.
- Pupils can choose a word from the hint picker or use **Hint for this word** while reading its definition. The first hint marks the starting letter and takes keyboard focus there. Pupils can then ask for the direction. Each new step costs one hint when hints are limited. Reopening a definition and asking again shows the furthest step already seen for that word for free.
- Continuing a saved game restores the visible clue. It stays beside the board until its word is found, another clue is chosen, or the pupil hides it. The direction can be requested there immediately, without reopening the picker.
- Definitions and the hint picker suspend both the countdown and play-time stopwatch. Closing them resumes an active game, preserves a manual pause, and never restarts a finished game.
- **Show solution** in the pupil area also pauses both clocks. Teachers can inspect the letters and definitions while the score and hints stay fixed. Hiding the answer key resumes play if it was running. Returning from the teacher panel restores keyboard focus to the pupil's last cell in an active game.
- The `Activity ready` card sits directly below the creation form and receives focus after a successful creation or example load. Its actions lead to the student area, sharing, and printing.
- Its read-only preview shows the exact generated board and word list, with an optional solution. Reviewing it does not start or reset a pupil's game; pending edits hide the old preview until regeneration.
- Shared links rebuild the exact same puzzle when opened. New links keep the activity in a `#p=` fragment, which is not sent to the hosting server; large activities can open on a pupil's first visit without exceeding its request-URL limit. Existing `?p=` links still load. If both forms are present, the fragment takes precedence.
- Shared activities have a 64 KiB UTF-8 JSON limit, applied equally when creating and reopening them. Word lists and definitions are never cut to fit: an oversized activity is rejected while the draft and previous board remain available.
- Any straight occurrence of a listed word counts, in either direction, even when it is not the generator's original placement. Each word counts once, and the selected cells remain highlighted after reopening. Hints and answer keys use the original placements.
- Invalid shared paths are rejected without overwriting an existing teacher draft. Saved selections that fail validation fall back to the original positions.
- The student start overlay shows the timer and available hints before the activity begins.
- A first/last-letter example explains how to select a word. Words marked with a book icon open a definition. Teachers can write their own as `word: definition` in the list; it replaces the library's and travels with shared links.
- Each teacher definition allows up to 160 characters. Longer definitions show their actual length and block creation or saving until shortened; the full draft and previous activity remain available. Importing a file with an overlong definition leaves the saved examples unchanged.
- The definition dialog has a **Listen** button that reads the word and its definition with a voice installed on the device for the puzzle's language. It is hidden when no such voice exists.
- Changing the interface language keeps the activity's original language attached to its words, definitions, title and printed content for assistive reading.
- **Full screen** in the pupil area hides the tabs so the board fills the projector.
- On phones, the word list appears above the grid and the activity actions below it.
- Tablets up to 1024px also place the words above the board, leaving room for larger cells. Colours live in a compact disclosure; contrast and full screen remain directly available.
- Found-word tiles remain fully clickable for definitions. After solving the entire board, **Review words** offers up to two definitions. After time expires or a pupil finishes early, the result lists every remaining word. Pupils can tap a word or review the whole list to see each path and its start and end coordinates on the original grid. Words with hints come first, including those without a dictionary definition. **Repeat this puzzle** resets progress on the same board.
- At the end of class a pupil can choose **Finish for today**, even on an untimed board. The confirmation pauses play time. Finishing keeps the partial result after a reload and lists all words left to find. Pupils can send the result separately if the teacher configured Google Forms.
- Finishing a word search with the keyboard moves focus to the result. Press Tab to choose an action and Enter to activate it. The result card expands to fit its controls in either tablet orientation.
- If a pupil tries to send results offline, a message appears beside **Send results**. Once the connection returns, the pupil can press the button again. Reconnecting never sends a result automatically.
- If Google Forms does not open in a new tab, use the link beside **Send results** to open the same prefilled form in the current tab. Press **Submit** in Google Forms to finish. The app keeps the pupil’s form link in memory only.
- Printable worksheets include the word list and a short vocabulary follow-up. Teachers can also print an answer key.
- New Google Forms activities require separate questions for first name, surname, result and topic, in that order. The teacher keeps the prefilled examples locally. Shared links contain the form address and empty question fields. Older links with three questions can still send the score. With fewer than three, the pupil can play and the send action stays hidden. When a form is configured, students are asked for a name or alias only when they press `Send results`, and see which data will be submitted; surnames are optional and the dialog can be dismissed. The result field reads `found/total · play time · clues used` (for example `8/8 · 04:12 · 2 hints`), and pupils are reminded to press Submit in the form that opens. Play time is also shown on untimed boards.
- The teacher PIN is a local classroom lock stored in the browser on that laptop; it is not server-backed authentication.

## Offline Updates

The teacher panel reports **Ready to use offline** only after the active service worker confirms that all files in its installed revision are still cached. This also works on the first visit, before the current page is controlled. Connection status alone does not establish readiness. Interrupted installation, missing cache entries, denied storage or an older worker without the status protocol show an unconfirmed state and a **Check again** action. With a connection, this action downloads missing files and checks them against the installed version before reporting readiness. Opening the app from disk shows **Local file**.

When an update is waiting, the panel explains how to activate it after class. An unsuccessful update does not remove the readiness of the previous complete version.

After a successful online visit has installed the offline files, the app can reopen without a connection. Each installed version contains a complete, integrity-checked set of HTML, scripts, styles and assets. A failed or inconsistent download leaves the previous version available.

Updates download in the background and wait until **all tabs or installed-app windows for this app are closed**. Open the app again to use the new version; refreshing a tab alone does not force an update. Drafts, examples and student progress are retained. First installation takes control on the next navigation, without replacing resources in a page that is already open.

The repository includes `offline-manifest.js`, generated from the single asset list in `scripts/generate-offline-manifest.js`. After editing runtime files, regenerate it; after shared HTML changes, regenerate localized pages first:

```bash
pnpm build:locales
pnpm build:offline
pnpm check:offline
```

Generation is a development step, not a requirement for running the app or opening `index.html` from `file://`. CI checks the manifest against the actual file contents. Service-worker cache cleanup is scoped to this app and its known legacy caches.

## Printable Versions

After creating an activity, choose **Prepare versions** in the teacher's activity card:

1. Select **2, 3 or 4 versions** (default: 2). Answer keys are included by default.
2. Prepare and review the grids. Version A is the exact reviewed board; B–D keep its words, size and difficulty with different word placements.
3. Choose **Print / PDF**. The document contains the worksheets first, then their matching answer keys, labelled A–D. Make as many copies of each model as needed.

In a batch, each worksheet and answer key occupies one A4 page. A content-fit check blocks printing if a sheet would overflow at readable type sizes. The dialog explains how to reduce the content. A single worksheet or answer key with long definitions can continue onto additional pages. Answer cells remain marked when browser background graphics are disabled.

Choose **Save this worksheet** before or after preparing versions to keep their exact grids and answer keys. If you have already saved this board, preparing more versions adds them to the same worksheet. Reopen it from **My worksheets** and choose **Prepare versions** to reprint them. Printing a smaller set keeps the other models available. The JSON backup includes the saved versions. Pupil links only share the main board.

Unsaved versions last until the activity changes or the page reloads. If the browser cannot store a batch, save a PDF before closing it. Preparing or cancelling a batch leaves the activity, draft and pupil progress intact. Generation stops after three attempts per model or six seconds in total. The app only prints complete batches.

## If the Browser Shows Warnings with `file://`

Some browsers add extra restrictions when a local HTML file is opened with a double click. If you see warnings in the console, start a very simple local server:

```bash
cd word-search
python3 -m http.server 8000
```

Then open `http://localhost:8000` in the browser.

## Features

- Automatic grid generation.
- Cooperative generation in short tasks, with a visible busy state and protection against duplicate submissions; the reviewed activity is replaced only after successful generation and validation.
- Easy, medium, and hard difficulty levels.
- Mouse, touch, and keyboard solving.
- Review step before opening the student area, sharing, or printing.
- Category-first vocabulary library and grouped advanced settings.
- Locally hosted Andika typeface for clear classroom reading.
- Teacher view with visible solution and quick actions.
- Optional timer and hint system.
- Shareable links that preserve the exact puzzle.
- Print or save as PDF from the browser.
- Optional Google Forms result submission.
- Catalan, Spanish, and English UI.

## Tests

1. Install dependencies:

```bash
pnpm install
pnpm exec playwright install chrome webkit
```

2. Run unit tests:

```bash
pnpm test:unit
```

3. Run static analysis:

```bash
pnpm lint
```

4. Verify the generated Spanish and English pages:

```bash
pnpm check:locales
pnpm check:offline
```

5. Run headless E2E tests:

```bash
pnpm test:e2e
```

The suite runs Chrome and Playwright WebKit, including keyboard, touch, responsive and accessibility cases. A dedicated `ipad-webkit` project tests an iPad device profile in portrait and landscape. WebKit is engine coverage, not a test on a physical iPad or the branded Safari app. PDF generation and service-worker-specific tests run on Chromium only. Use `--project=chromium`, `--project=webkit` or `--project=ipad-webkit` to select a project. Physical Safari verification is **pending**; use the [iPad classroom check](docs/ipad-classroom-check.md) when a device is available.

6. Run the full quality suite:

```bash
pnpm test
```

### Coverage

- `tests/unit/*`: puzzle logic, app helper logic, modal focus trapping, translation integrity, and data consistency.
- `tests/e2e/accessibility.spec.js`: Axe checks for teacher, active student, and completion states, each modal while open, plus tab keyboard behavior.
- `tests/e2e/student-flow.spec.js`: real teacher/student flow, start overlay, timer, reset, and return from teacher view.
- `tests/e2e/share-hint-form.spec.js`: shared links, hints, student form flow, and malformed shared URLs.
- `tests/e2e/beginner-flow.spec.js`: beginner examples in all three languages, exact shared puzzles, small screens, and two-letter selection with touch and keyboard.
- `tests/e2e/classroom-print.spec.js`: A4 worksheet and answer-key PDFs for 8×8 and 16×16 grids in all three languages, each checked for a single page.
- `tests/e2e/design-polish.spec.js`: compact progress through completion, responsive board sizing with long titles, and keyboard navigation from successful creation or validation errors.
- `tests/e2e/recovery-hints.spec.js`: incomplete drafts, pending changes, exact local recovery, pupil handoff, staged hints, storage failures, and accessibility of the new states.
- `tests/e2e/audit-regressions.spec.js`: numbered examples, alternate word occurrences and inverse words, exact selection recovery, older/invalid progress, malformed links and clearing invalid input.
- `tests/e2e/activity-integrity.spec.js`: complete definition round trips, long activity recovery, oversized-input preservation, conflicts between tabs, content language, duplicate generation and opening from disk.
- `tests/e2e/audit-followup.spec.js`: library conflicts during imports and pending deletion, long shared fragments against a server with a request-URL limit, same-page fragment navigation, and definition limits in all three languages.
- `tests/e2e/offline-updates.spec.js`: two incompatible releases served from an isolated in-memory server, waiting for every tab, offline reopening, interrupted downloads, integrity failures, retries, progress retention and preservation of other applications' caches.
- `tests/e2e/print-variants.spec.js`: 2–4 versions in all languages, paired answer keys, A4 PDFs, repeat printing, unchanged pupil progress, cancellation/failure, overflow handling, narrow screens, accessibility and local files.
- `tests/e2e/tablet.spec.js`: iPad WebKit profile with real tap input, viewport orientation changes, hints, exact progress recovery and the versions dialog in all three languages. These checks do not emulate the native virtual keyboard, physical finger dragging or Safari's system print sheet.
- `tests/e2e/independent-play.spec.js`: found-word hit targets, persistent hints, learning-dialog clock suspension, manual pause and expiry, end-of-activity review, exact teacher preview, and tablet cell sizes.

## CI

- GitHub Actions audits high-severity dependencies, then runs ESLint, generated-page/manifest checks, unit tests, and Chrome/WebKit E2E/accessibility tests on every `push` to `main` or `master` and on every `pull request`.
- The workflow lives in `.github/workflows/test.yml`.
