# volvo-bifrost

Lets me say "hey Siri, warm up the car" instead of digging out my phone and opening the Volvo app.

It's a small service in Docker on the Synology box. It wraps Volvo's [Connected Vehicle API](https://developer.volvocars.com/apis/connected-vehicle/v2/overview) and Energy API behind one REST API, and two things talk to it.

Siri Shortcuts do the actions (climate now, lock/unlock and friends later) and read the answer back. Same idea as the fan speed API in [mitsu-monitor](https://github.com/helloabunai/mitsu-monitor).

Homebridge, through an HTTP plugin, will put a few things on Home app tiles: battery, climate on/off, fuel.

## Status

Siri can warm up the car. The service logs in to Volvo (via the login command), keeps the tokens fresh, starts and stops the climate, and gives a spoken battery summary. Home tiles (Homebridge) are next.

## API

Everything except `/health` wants `Authorization: Bearer <API_TOKEN>`. Anything else gets `401` and the sentence "The API token doesn't match."

| Route | Answers |
| --- | --- |
| `GET /health` | `{"status": "ok"}` |
| `POST /v1/climate/start` | A sentence for Siri, e.g. "Starting the car's climate." |
| `POST /v1/climate/stop` | A sentence for Siri, e.g. "Stopping the car's climate." |
| `GET /v1/summary` | A sentence for Siri, e.g. "Battery 100%, 37 km electric range, plugged in, charging done." |
| `GET /v1/energy` | Volvo's Energy API state as JSON |

The plain-text routes always answer with a sentence, even when something goes wrong ("The car didn't respond. It may be asleep or out of signal.", "I need a fresh Volvo login before I can do that.", ...), with a matching HTTP status (200 when it worked). Climate commands wait up to 55 s for the car; each one is logged with its result and how long it took.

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

It asks for every permission the app has, including the "restricted" lock, unlock, engine start/stop and honk/flash (Volvo granted those for this app). `--all-scopes` is still accepted but no longer changes anything.

The service refreshes the tokens on its own and logs each refresh with the new lifetimes (access 5 min, refresh 90 days so far). When Volvo stops accepting the refresh token, it logs `Volvo login needed`, Siri says "I need a fresh Volvo login before I can do that.", and it's time to run the login command again.

## Siri Shortcuts

Make one Shortcut per phrase in the Shortcuts app. The Shortcut's name is what you say to Siri.

| Shortcut name | Method | URL |
| --- | --- | --- |
| Warm up the car | POST | `https://volvo.<your-ddns>.synology.me/v1/climate/start` |
| Stop warming the car | POST | `https://volvo.<your-ddns>.synology.me/v1/climate/stop` |
| How's the car | GET | `https://volvo.<your-ddns>.synology.me/v1/summary` |

Each one is two actions:

1. **Get contents of URL**: the URL above. Under "Show More": Method as above; Headers: add `Authorization` = `Bearer <API_TOKEN>`. Leave the request body alone (whatever it sends is ignored).
2. **Speak Text**: "Contents of URL".

They work at home and away, through DSM's HTTPS reverse proxy (see below). Climate commands can take a while: the car has to wake up and answer.

**Never share these Shortcuts.** A shared Shortcut includes its headers, and so the API token. Build them by hand on each device.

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
  -p 127.0.0.1:8090:8090 \
  -v bifrost-data:/data \
  helloabunai/volvo-bifrost:latest
```

The container runs as the non-root `node` user. `/data` is a named volume (`bifrost-data`), which picks up the right ownership automatically. If you swap it for a bind mount to a Synology folder, that folder must be writable by uid 1000, or the container will refuse to start with `DATA_DIR /data is not writable`.

### Deploying from the Mac to the Synology NAS

The code lives on the Mac; the NAS has no git. `scripts/deploy.sh` copies it over ssh and rebuilds there:

```
scripts/deploy.sh <ssh-host> [nas-dir]      # nas-dir defaults to /var/services/homes/alastairm/codeProjects/volvo-bifrost
DRY_RUN=1 scripts/deploy.sh <ssh-host>      # just list what would be sent
```

It sends every file git would track (so not `.env.local`, `node_modules`, `dist` or `data`), clears out the old code folders first so deleted files don't linger, then runs `sudo docker compose up -d --build` (sudo may ask for the NAS password) and shows the last log lines. The named volume, and so the Volvo login, survives redeploys.

First time only:

- Create `.env.local` in the NAS folder from `.env.example`. Don't copy the Mac one: its `DATA_DIR` is for local dev, and on the NAS it must stay unset (or `/data`) so tokens land in the volume. The script stops and says so if it's missing.
- The default folder lives in the NAS home share (`/var/services/homes/...`), which needs the Synology "user home" service enabled (Control Panel → User & Group → Advanced). Pass a different folder as the second argument if needed, e.g. `scripts/deploy.sh nas /volume1/docker/volvo-bifrost`.
- Then run the Volvo login on the NAS: `sudo docker exec -it volvo-bifrost node dist/login.js`.

If the NAS has no `docker compose`, the script says so; use the plain `docker run` route below.

### Rebuilding by hand on the NAS

```
ssh user@synology
cd /var/services/homes/alastairm/codeProjects/volvo-bifrost
sudo docker compose up -d --build
sudo docker logs -f volvo-bifrost
```

If you're using plain `docker run` instead: `sudo docker build --no-cache -t helloabunai/volvo-bifrost .`, then `sudo docker stop volvo-bifrost && sudo docker rm volvo-bifrost`, then the `docker run` line above with `sudo`.

### HTTPS through DSM's reverse proxy

The container only listens on `127.0.0.1:8090`, so plain HTTP never leaves the NAS. Phones and laptops reach it through DSM's reverse proxy, using the Synology DDNS wildcard certificate. That's a Let's Encrypt certificate DSM renews by itself, and iPhones and Macs trust it without any setup:

1. DSM → Control Panel → Login Portal → Advanced → Reverse Proxy → Create: source `HTTPS` `volvo.<your-ddns>.synology.me` port 443, destination `HTTP` `localhost` port 8090.
2. Control Panel → Security → Certificate → Settings: give `volvo.<your-ddns>.synology.me` the `*.<your-ddns>.synology.me` certificate.
3. Optional: an Access Control Profile on the rule that allows only the LAN (e.g. `192.168.1.0/24`) makes it home-only. Without one, it works from anywhere the router forwards 443 from (plus any geo-blocking in DSM).

DSM's proxy waits 60 s by default; climate commands give up after 55 s, so the reply gets through.

Homebridge on the same NAS (host networking) talks to `http://127.0.0.1:8090` directly.

## Security

This thing can start the car's climate today and will be able to unlock the car later, so:

- It's reachable from the internet through the HTTPS proxy, by choice: that's what makes Siri work away from home. What protects it is HTTPS plus the bearer token, so keep `API_TOKEN` long and random (`openssl rand -hex 24`) and never share the Shortcuts.
- Plain HTTP (port 8090) is bound to localhost only and must stay that way.
- Rejected requests are logged (`rejected unauthorized ...`): check the logs if something looks off. To change the token: edit `API_TOKEN` in the NAS `.env.local`, `sudo docker compose up -d --force-recreate`, update the Shortcuts.
- Before adding lock/unlock/engine endpoints, give those an extra guard (a separate token, or LAN-only for just those routes): with internet access, the token alone would be the key to the car.
