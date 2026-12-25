# Notes

Notes for one person, on your own server: rich notes with formatting and pictures, or plain Markdown notes with a
preview, kept in folders and the same on every device. They work offline too.

It runs as a small Node server with a web app on top, and installs everywhere: a Docker container for the server,
a web app you can install from the browser, desktop apps for Linux, Windows and macOS, and an Android app.

## Features

- **Rich or Markdown:** a rich note has a toolbar (headings, lists, checklists, quotes, code, links, tables) and
  pictures; a Markdown note is plain text with a preview. Switch a note between the two at any time. Every note is kept
  as Markdown.
- **Pictures:** pick, paste or drop them into a note. Phone photos are made smaller first.
- **Folders, pins and search:** keep notes together in folders, pin the ones you need at the top, and search every note.
- **Works offline:** each change is saved on the device first and sent to the server a moment later. Without a
  connection it waits and goes out by itself.
- **Nothing is lost:** a note changed on two devices at once keeps both versions.
- **Built for phones too:** one pane at a time with Back, menus on a long press.
- **Light and dark,** colours, wallpapers and motion of your choice.
- **Backups:** every note, folder and picture in one file that can be put back, and Markdown files added as notes.
- **Private by design:** one account only.
- **No server needed on the desktop and Android apps:** they can keep your notes on the device itself.

## Run the server with Docker

```sh
git clone https://github.com/userofit123/notes.git
cd notes
docker compose up -d --build
```

Open `http://<server>:8080` and choose a name and password: the first account is the owner's. Your notes are kept in
`./data`.

Options are in [`docker-compose.yml`](docker-compose.yml): a setup code the first account must give
(`NOTES_SETUP_CODE`, for a server others can reach before you sign up), and sign-in through a login proxy (`AUTH_HEADER`
with `TRUSTED_PROXIES`).

### HTTPS

Notes' sign-in sends a password and then a sign-in key with every request, so anything other than your own computer
should reach it over HTTPS. Two ways:

- **A reverse proxy** (Caddy, Traefik, nginx, Nginx Proxy Manager…) that does HTTPS in front of Notes. Keep port 8080
  closed to everything but the proxy, and set `BEHIND_HTTPS_PROXY=1` to hush the start-up warning.
- **Its own certificate:** set `TLS_CERT` and `TLS_KEY` to a certificate and its key (PEM files, mounted into the
  container), and Notes serves HTTPS itself on the same port.

Browsers only install the web app on an https address (or `localhost`). The app warns on the sign-in screen and in
Settings when the connection is plain http.

### One person

Notes is for one person: the account made on the first start is the only one that can sign in (through a login service
too), and there is no way to add anyone else.

### Updates

Settings → About shows when a newer Notes is out. The desktop app (Linux and Windows) and the Android app update
themselves: they download the new version in the background (Android only on Wi-Fi), then install it when you choose
*Restart to update* or *Install*. The macOS app, and an Android test build (a debug APK), point to the release page
instead.

To update the server: in its folder, `git pull` and `docker compose up -d --build`.

## Install it on your devices

- **Any browser (PWA):** open the server's address and choose *Install* (Chrome, Edge) or *Add to Home Screen* (Safari).
- **Desktop (Linux, Windows, macOS):** download the installer from the repository's Releases, or build it (below).
- **Android:** install the APK from Releases, or build it (below).

On the first start, the desktop and Android apps ask where your notes are kept:

- **On this device:** no server needed. Your notes stay on the computer or phone itself.
- **On your server:** connect to the Notes server you run, and see the same notes on every device.

Settings → Account can add the other one later and switch between them.

## Develop

Before changing anything, read [CONTRIBUTING.md](CONTRIBUTING.md): it lists the rules every change keeps.

Needs Node 22.

```sh
npm install
npm start        # the server on :8080 (data in ./data)
npm run dev      # the web app with live reload, in another terminal
npm test
npm run build    # the web app into dist/
```

Screen checks (needs Playwright: `npm i --no-save playwright && npx playwright install chromium`):

```sh
npm run build && AUTH=off DATA_DIR=$(mktemp -d) PORT=8099 node server/index.js &
NOTES_URL=http://localhost:8099/ node e2e/smoke.cjs
```

GitHub can run the tests, the build, the screen checks and an Android compile: Actions › Checks › Run workflow.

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

Needs the Android SDK and Java 17.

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
as `v0.2.0`.

## License

[PolyForm Noncommercial 1.0.0](LICENSE): you may use, change and share Notes for any noncommercial purpose. Selling
it or using it to make money is not allowed.
