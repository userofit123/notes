# Development

Watch Notes at **https://notes.local** while you work on it. Saved changes show at once: the page reloads the parts that
changed, and the server restarts by itself.

## Start and stop

Needs Docker, and once per computer the shared network: `docker network create proxy`.

```sh
docker compose -f docker-compose.dev.yml up -d      # start (installs packages first)
docker compose -f docker-compose.dev.yml logs -f    # watch the logs
docker compose -f docker-compose.dev.yml down       # stop
docker compose -f docker-compose.dev.yml down -v    # stop, and empty its account and notes
```

Without the proxy below, the same app is at http://127.0.0.1:8798.

The first visit asks you to make an account. Through the proxy it also asks for the setup code, which is in the log:

```sh
docker compose -f docker-compose.dev.yml logs web | grep "setup code" | tail -1
```

| Container | What it does |
|---|---|
| `notes-dev` | Vite (`src/`, live reload) and the server (`server/`, started again by `scripts/dev-server.mjs`) |
| `notes-dev-volumes-1` | Gets the volumes ready on every `up`, then exits |

- **Its data is its own.** The account and notes you make there are kept in the Docker volume `notes-dev_data`. It never
  sees `./data`.
- **Only the app's own files are in the container**, read only. Vite gives any file in its folder to whoever asks, so don't
  mount the whole checkout: `data/` holds real notes.
- After changing `index.html`, `vite.config.js`, `package.json` or `package-lock.json`, run
  `docker compose -f docker-compose.dev.yml restart web`. These are mounted one by one, and an editor that saves by
  replacing the file leaves the container with the old one.
- **Not in the development copy**, because `npm run build` makes them: the common spelling dictionaries, and the service worker
  (opening offline, installing the app). Check those with `npm run build` and `DATA_DIR=$(mktemp -d) npm start`.

## Name and HTTPS

- **Name** (once, needs sudo): `echo '127.0.0.1 notes.local' | sudo tee -a /etc/hosts`
- **HTTPS** comes from a Caddy proxy on the external `proxy` network, with a certificate from mkcert. In the proxy's
  `certs` folder:

  ```sh
  mkcert -cert-file notes.pem -key-file notes-key.pem notes.local
  ```

  In its Caddyfile:

  ```
  https://notes.local {
  	tls /etc/caddy/certs/notes.pem /etc/caddy/certs/notes-key.pem
  	encode zstd gzip
  	reverse_proxy notes-dev:5173
  }
  ```

  Check the file and load it, without restarting the proxy that other sites use:

  ```sh
  docker exec caddy-proxy caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
  docker exec caddy-proxy caddy reload   --config /etc/caddy/Caddyfile --adapter caddyfile
  ```

## Checks

```sh
npm test                 # one test compiles a Java file: skipped without a JDK (javac)
npm run lint
npm run typecheck        # the server's and the app's code
npm run build
npm run build:android    # when src/ changed
```

Screen checks run on the built app, with a server of their own and data that is thrown away. They use Playwright, which
`npm install` brings; its browser is installed once with `npx playwright install chromium`:

```sh
D=$(mktemp -d)
AUTH=off DATA_DIR="$D" PORT=8099 node server/index.js & SERVER=$!
NOTES_URL=http://localhost:8099/ node e2e/smoke.cjs
kill "$SERVER"; rm -rf "$D"
```

The other checks in `e2e/` say in their first lines what they need; `.github/workflows/release.yml` shows how a release
runs them.
