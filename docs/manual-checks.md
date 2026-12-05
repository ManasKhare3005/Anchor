# Manual checks

Automated tests can't do these. Run them once on a real computer after a release build. Use the
fixture sites only, served locally (for example `python -m http.server 8000 -d fixtures`, then
`http://localhost:8000/sites/riverbank/v1/home.html`); never a real bank, health or email
account. Item 9 is the one exception: a public page, never logged in.

Build and load first: `npm run build`, then load `packages/extension/.output/chrome-mv3`
unpacked in Chrome and in Edge (see `CLAUDE.md`, Commands).

| #   | Check                                                                                          | Expected                                                                          | Chrome | Edge |
| --- | ---------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- | ------ | ---- |
| 1   | Install prompt (load the packed or store build, not unpacked)                                  | Asks for "Read and change all your data on all websites" and nothing else (D-020) |        |      |
| 2   | Click the Anchor toolbar icon                                                                  | The side panel opens on the right                                                 |        |      |
| 3   | With the panel open, switch to another tab                                                     | The panel follows the new tab's website                                           |        |      |
| 4   | Make a button "not found", tap "Email it to my helper"                                         | The computer's email app opens with the helper's address and the short note only  |        |      |
| 5   | Same, tap "Copy the help note", paste into Notepad                                             | The same short note, no page content                                              |        |      |
| 6   | Look-alike banner with a screen reader (Narrator or NVDA)                                      | Read out once, Close reachable with Tab, said as a button                         |        |      |
| 7   | Look-alike banner and ring in Windows high contrast (Settings, Accessibility, Contrast themes) | Drawn in the theme's colours, still visible                                       |        |      |
| 8   | Browser zoom at 200% (Ctrl and +) on a fixture page with Adapt on                              | Ring still sits on the button; nothing overlaps the panel                         |        |      |
| 9   | A big public page (a shopping category page, not logged in) with Adapt on                      | No noticeable freeze after the page loads; Show original is instant               |        |      |

For 6 and 7, the banner needs a look-alike address. Close every Chrome window, start Chrome with
`chrome.exe --host-resolver-rules="MAP *.test 127.0.0.1"`, save a button on
`http://riverbank.test:8000/sites/riverbank/v1/home.html`, then open the same page at
`http://rlverbank.test:8000/...`.

Write the date and the browser version in the table when done, and add anything odd to
`docs/PROGRESS.md` under Questions.
