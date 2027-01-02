# Notes

Notes for one person, on your own server: rich notes with formatting and pictures, or plain Markdown notes with a
preview, kept in folders and the same on every device. They work offline too.

It runs as a small Node server with a web app on top, and installs everywhere: a Docker container for the server,
a web app you can install from the browser, desktop apps for Linux and Windows, and an Android app.

## Features

- **A full document editor, or Markdown:** a rich note has fonts, sizes, colours, highlight, underline, sub- and
  superscript, alignment, lists, checklists, indents, tables, quotes, code, links and pictures. A Markdown note is plain
  text with a preview. Switch a note between the two at any time.
- **Folders and subfolders,** with colours: folders inside folders (up to 8 levels), shown down the side or as tiles in a file-browser
  view, with the path to where you are.
- **Several notes open:** tabs, a second note beside the first, and a note in a window of its own (desktop app).
- **Settings in layers:** the account sets the defaults (keep offline, encrypt, lock, new note type, sort); a folder,
  subfolder or note can set its own, and the closest one wins.
- **Works offline:** each change is saved on the device first and sent to the server a moment later. Each folder (or
  note) can choose whether it's kept on the device.
- **Encryption:** with a Notes password, the names, words and pictures of notes are encrypted on the device before
  they reach the server. Anyone with the server's files can still see when each note was made and changed, its size,
  kind, folder and pin, the kind of device, and how many pictures it has. Linked files aren't encrypted, even in
  an encrypted folder: their name and path stay readable, and so do the words of files linked from the server. Notes asks whether to encrypt all your notes once the password is made; a
  folder can choose for itself. A recovery code is shown once.
  Changing the password (or using the recovery code) gives the notes a new key, and every device asks for the new
  password. Update Notes on every device first: a device on 0.1.24 or older can't take the new key, and keeps what was
  written on it until it is updated. Turning off the Notes password needs the updated server, and taking a folder's lock
  off needs an app newer than 0.1.27.
- **Locks:** lock Notes itself, or any folder or note, with the Notes password, a password of its own, or a fingerprint
  on Android. Locked again when Notes has been away a while.
- **Every kind of note file:** open Markdown, text, HTML, Word (.docx), OpenDocument (.odt), RTF and PDF files, and
  save a note as any of them (PDF through printing). Old Word (.doc) and PDF files are read only.
- **Files that stay where they are:** browse folders on the server (see Server folders below) or on your device, and
  either copy a file in as a note or link it: a linked file stays in its place, Notes shows it, and your changes are
  saved back to it. A whole folder can be linked. Editing a linked Word, OpenDocument, RTF or web page file changes only
  what you edited; Notes asks first if something can't be kept. Books can't load anything from the web.
- **Nothing is lost:** a note changed on two devices at once keeps both versions.
- **Built for phones too:** one pane at a time with Back, menus on a long press.
- **Light and dark,** colours, wallpapers and motion of your choice.
- **Backups:** every note, folder and picture in one file that can be put back.
- **Updates itself:** the desktop and Android apps check for a newer version, download it and install it when you say.
- **No server needed on the desktop and Android apps:** they can keep your notes on the device itself.

## Run the server with Docker

```sh
git clone https://github.com/userofit123/notes.git
cd notes
docker compose up -d --build
```

Open `http://<server>:8080` and choose a name and password: the first account is the owner's. Your notes are kept in
`./data`.

A brand-new server also asks for its setup code, so a stranger who finds it first can't make it theirs. The server
prints the code when it starts: `docker compose logs notes | grep "setup code"`. To choose it yourself, set
`NOTES_SETUP_CODE`. In Docker or Podman it's always asked: there every visitor reaches Notes from the container's own
network, so it can't tell who is at home. Run without a container, Notes asks only visitors from outside your own
network (this computer, your home or office network, a private VPN) and through a proxy.

If the log says the account file can't be used, your notes are safe: follow the steps in the log. `users.json.bak` is a
copy of the account file.

### Settings

Set these under `environment:` in [`docker-compose.yml`](docker-compose.yml), then run `docker compose up -d`. None is
needed to start.

| Setting | What it does | Without it |
| --- | --- | --- |
| `PORT` | The port Notes listens on | `8080` |
| `LISTEN_HOST` | The one address it listens on, like `127.0.0.1` (this computer only). Leave it out in a container | every address |
| `DATA_DIR` | Where the account, notes and pictures are kept | `/data` in the container, `./data` outside one |
| `NOTES_SETUP_CODE` | Your own setup code for a brand-new server | a code printed in the log |
| `AUTH` | `off` turns sign-in off (see Sign-in off) | `on` |
| `ALLOWED_HOSTS` | With sign-in off, the names Notes may be reached by, separated by commas | names of your own network |
| `AUTH_HEADER` | The header in which your login proxy sends the person's name. Needs `TRUSTED_PROXIES` | Notes' own sign-in |
| `TRUSTED_PROXIES` | The addresses or network ranges of your own proxies, separated by commas | none |
| `BEHIND_HTTPS_PROXY` | `1`: a proxy in front does HTTPS, so there is no warning at the start | a warning |
| `TLS_CERT` | The certificate file, for HTTPS without a proxy (see HTTPS) | plain http |
| `TLS_KEY` | The certificate's key file | plain http |
| `NOTES_FILES` | Folders on the server that Notes may show (see Server folders) | none |
| `NOTES_BOOKS_GB` | How many GB all books may take together | `20` |
| `RELEASE_TOKEN` | A GitHub token for reading the releases, only if you keep your copy of Notes in a private repository | none |

### HTTPS

Notes' sign-in sends a password and then a sign-in key with every request, so anything other than your own computer
should reach it over HTTPS. Two ways:

- **A reverse proxy** (Caddy, Traefik, nginx, Nginx Proxy Manager…) that does HTTPS in front of Notes. Keep port 8080
  closed to everything but the proxy, and set `BEHIND_HTTPS_PROXY=1` to hush the start-up warning.
- **Its own certificate:** set `TLS_CERT` and `TLS_KEY` to a certificate and its key (PEM files, mounted into the
  container), and Notes serves HTTPS itself on the same port.

Browsers only install the web app on an https address (or `localhost`). The app warns on the sign-in screen and in
Settings when the connection is plain http.
The Android app uses plain http only on your home network (an address like `nas.local`, or one of the home network's
own); anywhere else it needs https. Certificates you add to the phone yourself (a home server's own) are trusted.

### Sign-in off

With `AUTH: "off"` (only when something else already protects Notes), Notes answers only to the names it knows: an IP
address, `localhost`, this computer's own name, and names only your own network can give (one word like `nas`, or names
ending in `.local`, `.lan`, `.home.arpa`, `.internal`). Reached by another name, like `notes.example.com`, list it in
`ALLOWED_HOSTS` in `docker-compose.yml` (`ALLOWED_HOSTS: "notes.example.com, *.example.org"`) and restart. This stops
other websites from reaching your notes through your browser (DNS rebinding). Until then, that address shows a page
with the exact line to add, the apps say the same, and the log names the address.

### One person

Notes is for one person: the account made on the first start is the only one that can sign in (through a login service
too), and there is no way to add anyone else.

### Updates

Settings → About shows when a newer Notes is out. The desktop app (Linux and Windows) and the Android app update
themselves: they download the new version in the background (Android only on Wi-Fi), then install it when you choose
*Restart to update* or *Install*. An Android test build (a debug APK) points to the release page instead.

To update the server: in its folder, `git pull` and `docker compose up -d --build`.

## Server folders

Notes can show files that are already on the server without moving them. Mount the folders into the container and name
them in `NOTES_FILES`: a name, the folder inside the container, and `:rw` to let Notes save linked files back (without
it, a folder is read only).

```yaml
    environment:
      NOTES_FILES: "Documents=/files/documents:rw, Archive=/files/archive"
    volumes:
      - /path/on/the/server/documents:/files/documents
      - /path/on/the/server/archive:/files/archive:ro
```

In Notes, choose **Browse files** (the arrow beside New note). Hidden files and anything outside these folders are never
shown.

## Install it on your devices

- **Any browser (PWA):** open the server's address and choose *Install* (Chrome, Edge) or *Add to Home Screen* (Safari).
- **Desktop (Linux, Windows):** download the installer from the repository's Releases, or build it (below).
- **Android:** install the APK from Releases, or build it (below). It needs Android 8.0 or newer. A new phone set up
  from an old one doesn't copy Notes' data: sign in to your server there and your notes come back. Notes kept only on
  the phone itself move with a backup file.

The desktop installers aren't signed (signing costs money), so each takes one more step the first time:

- **Windows:** if SmartScreen says it protected your PC, choose *More info*, then *Run anyway*.
- **Linux AppImage:** make it runnable first, then open it: `chmod +x Notes-*.AppImage`. The deb and rpm install as
  usual.

On the first start, the desktop and Android apps ask where your notes are kept:

- **On this device:** no server needed. Your notes stay on the computer or phone itself.
- **On your server:** connect to the Notes server you run, and see the same notes on every device.

Settings → Account can add the other one later and switch between them.

## Develop

Before changing anything, read [CONTRIBUTING.md](CONTRIBUTING.md): it lists the rules every change keeps.
[docs/development.md](docs/development.md) sets up a development copy in Docker, with live reload and data of its own.

Needs Node 22. One test also needs a JDK (`javac`); without one it is skipped.

```sh
npm install
npm start        # the server on :8080 (data in ./data)
npm run dev      # the web app with live reload, in another terminal
npm test
npm run lint      # ESLint
npm run typecheck # the code, type-checked
npm run build    # the web app into dist/
```

Screen checks (Playwright comes with `npm install`; its browser: `npx playwright install chromium`):

```sh
npm run build
AUTH=off DATA_DIR=$(mktemp -d) PORT=8099 node server/index.js & SERVER=$!
until curl -fs http://localhost:8099/ > /dev/null; do sleep 1; done   # until the server answers
NOTES_URL=http://localhost:8099/ node e2e/smoke.cjs
kill $SERVER
```

GitHub runs the code checks, the tests, the build, the screen checks and an Android compile on every push to main and
every pull request (Actions › Checks), and when asked (Run workflow).

To change the icon, edit `public/icon.svg` and run `node scripts/icons.mjs`: it makes every size for the web, desktop
and Android apps.

### Desktop app

```sh
npm run build
cd desktop && npm install
npm start                  # run it
npm run dist:linux         # AppImage, deb, rpm   (also dist:win, dist:mac)
```

Installers are written to `desktop/dist/`.

### Android app

Needs the Android SDK, Java 21 and Node 24.

```sh
npm run build:android    # the app into dist-android/
cd android && npm install && npm run sync
cd android && ./gradlew assembleDebug   # app/build/outputs/apk/debug/app-debug.apk
```

To sign a release build, set `NOTES_KEYSTORE`, `NOTES_KEYSTORE_PASSWORD` and optionally `NOTES_KEY_ALIAS` /
`NOTES_KEY_PASSWORD`, then run `./gradlew assembleRelease`.

The Release workflow signs the APK when the repository has the secrets `NOTES_KEYSTORE_B64` (the keystore file in
base64), `NOTES_KEYSTORE_PASSWORD` and optionally `NOTES_KEY_ALIAS` / `NOTES_KEY_PASSWORD`. Without them it publishes a
debug APK, which can't update itself: Android only installs an update signed with the same key.

### Releases

The GitHub Actions workflows run only when started by hand: **CI** tests and builds everything, and **Release** builds
every installer and attaches them to a GitHub release: type a version (for example `0.2.0`) and it releases main
as `v0.2.0`. The release stays a draft until every app is attached, and is then published in one go. If a part fails,
nothing is public: choose *Re-run failed jobs*, or fix main and run it again with the same version.

## License

[PolyForm Noncommercial 1.0.0](LICENSE): you may use, change and share Notes for any noncommercial purpose. Selling
it or using it to make money is not allowed.

Every copy of Notes carries the licenses of the font and the libraries it is made with (Settings → About, or the file
`licenses.txt`). The spelling dictionaries (the common ones come with the app, the others are fetched from their project when picked) are the Hunspell
[dictionary packages](https://github.com/wooorm/dictionaries), each under its own licence: the app carries, beside each one inside it,
its licence (`dictionaries/<language>.license.txt`).
