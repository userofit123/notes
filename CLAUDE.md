# Notes: working notes

A self-hosted notes app for one person: rich and Markdown notes, folders, linked files and books. Vue 3 (`<script setup>`,
plain JavaScript) with Vite, a Node server with no npm dependencies, and the same code in a desktop app (Electron) and an
Android app (Capacitor).

Read [CONTRIBUTING.md](CONTRIBUTING.md) first: its rules are binding. What it is for: [PRODUCT.md](PRODUCT.md). How it
looks: [DESIGN.md](DESIGN.md). Running it while you work: [docs/development.md](docs/development.md). Local notes live in
`workflow/`, which is not in git: read them if they are there.

## Layout
- `server/`: `index.js` serves the app and the API; each part gives its own routes as `"GET /api/…": handler`:
  `auth.js` (the account), `notebook.js` (notes, folders, pictures, versions; files under `DATA_DIR/notebook/`), `files.js`
  (the folders in `NOTES_FILES`), `release.js` (newer versions), `dictionaries.js` (for older apps). `hosts.js`: the names it
  answers to. `net.js`: reading requests and asking other addresses. `folders.js`: folder rules, used by the page too.
- `src/stores/notebook.js`: the notes on this device, saved first and then sent. The app imports from this file; the code is in
  `stores/notebook/`, a file per job: `state`, `keep` (the device's copy), `edit`, `folders`, `push`, `pull`, `sync`, `locked`, `relock`,
  `off`, `pictures`, `files` (a file's locks), `books`, `trash`, `versions`, `windows` (two open at once) and a few small ones. `stores/notes.js`: the pop-up messages.
- `src/core/`: app-wide behaviour. `notebookDb.js` (the device's database), `server.js`, `accounts.js`, `vault.js` and
  `locks.js` (encryption, locks), `linked.js` (files that stay where they are), `theme.js`, `device.js`, `platform.js`,
  `back.js`, `popups.js`, `menu.js`, `ask.js`, `tip.js`, `motion.js`, `spell.js`.
- `src/lib/`: note formats, settings in layers, books, tags, links, gestures, away from the screens.
- `src/components/`: `notes/` the app itself, `app/` Settings and pop-ups, `auth/` sign-in, `fields/` choice fields.
  - `notes/NotesApp.vue` puts it together: sidebar, list, tabs, the open note, keys. Each part's code is in a
    `use….js` beside it (`useTabs`, `useSearch`, `useTree`, `useNoteMenu`, `useFind`, `usePrint`, `useDrag`, `useKeys` …); what opens and
    goes to a note or folder, and the template, are in the file itself. `NoteEditor.vue` is a rich note
    (Tiptap), `MdEditor.vue` a Markdown one (CodeMirror), `BookReader.vue` books and PDFs, `FileBrowser.vue` Files.
- `src/styles/`: all CSS, tokens first (`src/style.css` gives the order). A later rule in `notes.css` often replaces an
  earlier one: search the whole file for a class before changing it.
- `desktop/`, `android/`: the wrappers. Both give the page `window.notesApp` (`desktop/preload.js`, `src/core/androidApp.js`).
- `test/`: Node's test runner. `e2e/`: checks in a real browser; each file's first lines say what it needs.

## Rules
- **The repository is public.** Nothing that identifies a person, and no local paths, in code, tests, docs or commits.
  `test/repoHygiene.test.js` also refuses network addresses other than this computer's and documentation ones.
- **`data/` holds real notes.** Never read it, print it or run a check on it: give every server you start its own
  `DATA_DIR`.
- **Notes are never lost.** A change is kept on the device before it is sent, and two versions of a note are both kept.
  Locked, encrypted, offline and linked notes each go their own way through the store: check the ones you touch.
- **One change, every version.** The server, web, desktop and Android versions share `src/`; the desktop app also runs
  `server/` on the computer itself. With no server (an Android phone's own account) nothing is asked: `noServer()`.
- **Older apps and servers meet newer ones.** A device uses a new server ability only when the server says it has it
  (`CAPS` in `server/notebook.js`), and data kept by an earlier version still opens (`test/migrate.test.js`).
- **The server stays free of npm packages** (Node's own modules only), and never imports from `src/`: it ships without it.
- **Nothing is asked of other sites** except GitHub for a newer version and for a spelling dictionary the app doesn't
  carry (once, when its language is picked), and a web picture in a note after a tap. The server asks through `safeFetch`
  (`server/net.js`). Fonts, scripts and the common dictionaries ship with the app.
- **The page calls the server through `src/core/server.js`**, so it also works in the apps, where the server is elsewhere.
- **How Notes looks and behaves is each device's own setting**, never sent to the server. Only encryption and locks go with
  the notes (`SYNCED` in `src/lib/settings.js`).
- **Colours, corners, type and motion come from the tokens** (`src/styles/tokens.css`, `src/core/theme.js`).
- **A computer and a phone, light and dark**, and text in either direction: use logical properties (`inline-start`).
- **Everything that opens closes with Escape and the phone's Back**: register it with `useBack` (`src/core/back.js`), a small
  pop-up with `popupRules` (`src/core/popups.js`).
- Reuse the shared parts before adding one: `ask()`, `openMenu()`, `data-tip`, `.glass-pop`, `.seg`, `.btn`, `.ib`, `SelectBox`.
- Comments say why. One marked `(R)` records a decision of the owner: keep what it says unless asked to change it.
- Plain, short wording in the app.
- Logic and bug fixes get a test in `test/`; a rule about the screen gets a check in `e2e/`.
- A change people can see goes through the design skills `impeccable` and `emil-design-eng`, if you have them.

## Develop and check
- `docker compose -f docker-compose.dev.yml up -d`: live reload with data of its own (docs/development.md).
- Once, when the change is done: `npm test`, `npm run lint`, `npm run typecheck` and `npm run build`; for
  `src/` also `npm run build:android`; for visible changes the screen checks.
- Once per clone: `git config core.hooksPath .githooks`.

## Releases
Started by hand (Actions › Release, with a version that `package.json` and `desktop/package.json` already carry). GitHub
writes the release notes, so there is no changelog, and a commit message says what changed for the person using the
app. Never push, tag, change a version or start a workflow unless asked.
