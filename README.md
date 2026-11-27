# volvo-bifrost

Bridge between Volvo's developer APIs and Apple devices, so I can say "hey Siri, warm up the car" instead of opening the Volvo app.

A small service runs in Docker on the Synology box and wraps Volvo's [Connected Vehicle API](https://developer.volvocars.com/apis/connected-vehicle/v2/overview) and Energy API behind one REST API. Two things talk to it:

- **Siri Shortcuts** for actions (climate, lock/unlock, etc.) and spoken answers. Same idea as the fan speed API in [mitsu-monitor](https://github.com/helloabunai/mitsu-monitor).
- **Homebridge**, via an HTTP plugin, for Home app tiles (battery, climate on/off, fuel).

## Status

Volvo login + first endpoint. The service logs in to Volvo (once, via the login command), keeps the tokens fresh, and serves the car's energy state (battery etc.) at `GET /v1/energy`. Everything except `GET /health` wants the bearer token.

## Configuration

All configuration is via environment variables (see `.env.example`):

| Variable | Required | Default | Meaning |
| --- | --- | --- | --- |
| `API_TOKEN` | yes | – | Bearer token for every route except `/health` (min 16 chars, `openssl rand -hex 24`) |
| `PORT` | no | `8090` | Port the API listens on |
| `DATA_DIR` | no | `/data` | Persistent state (Volvo login tokens). Leave unset on the NAS |
| `VOLVO_CLIENT_ID` | yes | – | From the published Volvo app (`vid-...`; old `dc-...` apps are refused) |
| `VOLVO_CLIENT_SECRET` | yes | – | From the published Volvo app |
| `VOLVO_VCC_API_KEY` | yes | – | Primary VCC API key |
| `VOLVO_VIN` | no | the only car on the account | Which car, if the account has several |
| `VOLVO_REDIRECT_URI` | no | `https://helloabunai.github.io/volvo-bifrost/callback` | Must match the Volvo app |

## Local dev

```
npm install
cp .env.example .env.local      # fill it in, and set DATA_DIR to somewhere writable like ./data (git-ignored)
npm run login                   # one-time Volvo login, see below
npm run dev                     # tsx watch, loads .env.local
npm test
```

```
curl http://localhost:8090/health
curl -H "Authorization: Bearer $API_TOKEN" http://localhost:8090/v1/energy
```

## Volvo login

The service needs a Volvo login before it can talk to the car. Run the login command (locally `npm run login`, on the NAS `sudo docker exec -it volvo-bifrost node dist/login.js`):

1. It prints a Volvo login link. Open it, log in.
2. The browser lands on the [callback page](https://helloabunai.github.io/volvo-bifrost/callback), which shows a one-time code. Copy it.
3. Paste it into the command (the whole callback URL works too). It expires within minutes and only works once.

It then saves the tokens to `DATA_DIR`, prints which permissions (scopes) Volvo granted and how long the login lasts, lists the cars on the account (VINs masked) and reads the battery level. The running service picks up the new login without a restart.

`--all-scopes` also asks for lock, unlock, engine start/stop and honk/flash. Those are "restricted" and may need Volvo's approval: if they aren't granted, the login fails and the callback page shows Volvo's error.

The service refreshes the tokens on its own and logs each refresh with the new lifetimes. When Volvo stops accepting the refresh token, it logs `Volvo login needed`, `/v1/energy` answers `503 {"error": "Volvo login needed"}`, and it's time to run the login command again.

## Docker

```
cp .env.example .env.local      # fill it in
docker compose up -d --build
docker logs -f volvo-bifrost
```

Or without compose:

```
docker build -t helloabunai/volvo-bifrost .
docker run -d --name volvo-bifrost --restart unless-stopped \
  --env-file .env.local \
  -p 8090:8090 \
  -v bifrost-data:/data \
  helloabunai/volvo-bifrost:latest
```

The container runs as the non-root `node` user. `/data` is a named volume (`bifrost-data`), which picks up the right ownership automatically. If you swap it for a bind mount to a Synology folder, that folder must be writable by uid 1000, or the container will refuse to start with `DATA_DIR /data is not writable`.

### Deploying from the Mac to the Synology NAS

The code lives on the Mac; the NAS has no git. `scripts/deploy.sh` copies it over ssh and rebuilds there:

```
scripts/deploy.sh <ssh-host> [nas-dir]      # nas-dir defaults to ~/volvo-bifrost on the NAS
DRY_RUN=1 scripts/deploy.sh <ssh-host>      # just list what would be sent
```

It sends every file git would track (so not `.env.local`, `node_modules`, `dist` or `data`), clears out the old code folders first so deleted files don't linger, then runs `sudo docker compose up -d --build` (sudo may ask for the NAS password) and shows the last log lines. The named volume, and so the Volvo login, survives redeploys.

First time only:

- Create `.env.local` in the NAS folder from `.env.example`. Don't copy the Mac one: its `DATA_DIR` is for local dev, and on the NAS it must stay unset (or `/data`) so tokens land in the volume. The script stops and says so if it's missing.
- `~` on the NAS needs the Synology "user home" service enabled (Control Panel → User & Group → Advanced). Otherwise pass an absolute folder, e.g. `scripts/deploy.sh nas /volume1/docker/volvo-bifrost`.
- Then run the Volvo login on the NAS: `sudo docker exec -it volvo-bifrost node dist/login.js`.

If the NAS has no `docker compose`, the script says so; use the plain `docker run` route below.

### Rebuilding by hand on the NAS

```
ssh user@synology
cd ~/volvo-bifrost
sudo docker compose up -d --build
sudo docker logs -f volvo-bifrost
```

If you're using plain `docker run` instead: `sudo docker build --no-cache -t helloabunai/volvo-bifrost .`, then `sudo docker stop volvo-bifrost && sudo docker rm volvo-bifrost`, then the `docker run` line above with `sudo`.

## Security

This thing will be able to unlock the car. Keep it on the LAN (or Tailscale). **Never port-forward it to the internet**, token or not.
