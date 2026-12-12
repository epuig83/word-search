# Physical iPad classroom check

Status: **Pending — no physical iPad was available during implementation.**

The automated `ipad-webkit` project covers touch taps, portrait/landscape viewports, hints, recovery and the printable-versions dialog in Catalan, Spanish and English. A real-device pass is still needed for native Safari behaviour, finger dragging, the on-screen keyboard, offline storage and system printing.

## Record before testing

- Date, iPad model, iPadOS and Safari version:
- Tested app URL and release/commit:
- Browser tab or installed home-screen app:
- Result: pending / passed / issue found

Use a disposable activity so existing classroom work is not replaced. Allow about 10–15 minutes. No pupil names or real results are needed.

## Classroom walkthrough

1. Open the app in Safari with a connection. Wait for **Ready to use offline** in the teacher panel.
2. Enter a short topic and 4–6 words with the on-screen keyboard. Add one definition longer than 160 characters and verify its warning remains readable above the keyboard, creation is blocked and the text survives reload. Shorten it and create the activity. Check that fields and creation controls remain reachable while the keyboard is open.
3. Open the pupil area. Find one word with first/last-letter taps and another by dragging a finger. Scroll outside the board and check the bottom row is reachable without accidental selections.
4. Rotate the iPad both ways. Verify the full grid, word list and hint controls remain usable; use both stages of a hint.
5. Reload and continue. Verify the same letters, found words and used hints return. Try **New pupil** and verify the board stays the same while progress resets.
6. Return to the teacher panel with the local PIN (default `1234` unless changed). Prepare four versions. Check A matches the original and that the dialog's options and buttons remain reachable in both orientations.
7. Open **Print / PDF**. Check eight pages: worksheets A–D followed by matching answer keys A–D. Check labels, last rows, word lists and solution markings. Cancel once, reopen and confirm the same models; save a PDF if possible. AirPrint on paper is optional if no printer is available.
8. While the app reports offline readiness, enable airplane mode, close Safari's app tabs, reopen the app URL and continue the activity. Prepare another batch without a connection. Check that the indicator describes offline readiness correctly.
9. Restore the connection. If an update is available, leave the activity open and verify it is not interrupted. After class, close every app tab/window and reopen to apply it. Mark this step **not exercised** if no update is available.
10. Share an activity with many words and definitions using Safari's share sheet. Open the complete `#p=` link in a fresh private tab and verify the exact board and definitions; also paste a different shared link into that same tab. If the receiver still runs an older release without fragment support, close every app tab and reopen to activate the update first.
11. Open two teacher tabs from the same saved draft. Import examples in one and verify that the other pauses. Use **Load the saved work**, import a second file and reload: both sets of examples must remain. Use disposable examples only.
12. Save a worksheet with four versions. Reload, open it from **My worksheets** and check that all four models and their answer keys match the first PDF. Print two versions, then switch back to four and compare again.
13. Open a shared `te` / `té` activity online. If an update is waiting, finish the previous activity, close all app windows and reopen the same link. Check that the two spellings are distinct. Once offline readiness is confirmed, reopen the link in airplane mode.
14. On a board with ten words and a test form, choose **Finish for today**. Expand the remaining words in landscape and portrait. Check that all actions can be reached. In airplane mode, press **Send results** and check the message beside the button. Reconnect and verify that the form stays closed until you choose to retry.
15. Find one word and use a hint on a timed board. Open a different shared link, tap **Start**, check the original title and score, and cancel. Reopen the original link and verify the letters, hints and countdown. In the teacher panel, press Return in the title field and cancel the warning. Check that the same game is still available.
16. With a disposable test form and a fictional alias, try **Send results**. If Safari blocks the new tab, use the link below the button and check that the same tab shows the prefilled form. Leave without submitting and check that starting fresh removes the link.

For the pupil observation, enable **Play from definitions** with six familiar words. Let the pupil read a definition and ask for help unaided. Observe whether they find **Hint for this word** and can continue from the marked letter. After they finish, check whether **Review words** starts with a word for which they asked for the direction.

Try a second activity with hints switched off. After reading a clue, tap **Find on the board**. Check in both orientations that the definition stays readable while the pupil selects letters in the first and last rows. On a timed definition activity, let the time run out with some words still to find and check that **Review words** shows their answers.

Record each step independently; a pending or unavailable hardware check remains pending after automated tests pass.

For an issue, record the numbered step, expected behaviour, observed behaviour and whether it repeats. A screenshot without pupil information is useful. Do not mark the physical check passed based on automated WebKit results.
