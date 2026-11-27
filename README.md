# volvo-bifrost

Bridge between Volvo's developer APIs and Apple devices, so I can say "hey Siri, warm up the car" instead of opening the Volvo app.

A small service runs in Docker on the Synology box and wraps Volvo's [Connected Vehicle API](https://developer.volvocars.com/apis/connected-vehicle/v2/overview) and Energy API behind one REST API. Two things talk to it:

- **Siri Shortcuts** for actions (climate, lock/unlock, etc.) and spoken answers. Same idea as the fan speed API in [mitsu-monitor](https://github.com/helloabunai/mitsu-monitor).
- **Homebridge**, via an HTTP plugin, for Home app tiles (battery, climate on/off, fuel).

## Status

Skeleton only. It runs, checks its config, answers `GET /health`, and wants a bearer token for everything else. No Volvo calls yet.

## Configuration

All configuration is via environment variables (see `.env.example`):

| Variable | Required | Default | Meaning |
| --- | --- | --- | --- |
| `API_TOKEN` | yes | – | Bearer token for every route except `/health` (min 16 chars, `openssl rand -hex 24`) |
| `PORT` | no | `8090` | Port the API listens on |
| `DATA_DIR` | no | `/data` | Persistent state (Volvo OAuth tokens, later) |
| `VOLVO_*` | not yet | – | Volvo app credentials and VIN, for the next step |

## Local dev

```
npm install
cp .env.example .env.local      # fill in API_TOKEN, and set DATA_DIR to somewhere writable like ./data
npm run dev                     # tsx watch, loads .env.local
npm test
```

```
curl http://localhost:8090/health
```

## Docker

```
cp .env.example .env.local      # fill in API_TOKEN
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

### Rebuilding on the Synology NAS

Synology container manager needs root.

```
ssh user@synology
cd /path/to/volvo-bifrost          # wherever you rsync'd or cloned it

# Rebuild and replace the running container (the named volume, and so the Volvo tokens, survive)
sudo docker compose up -d --build

# Confirm it came up cleanly
sudo docker logs -f volvo-bifrost
```

If you're using plain `docker run` instead: `sudo docker build --no-cache -t helloabunai/volvo-bifrost .`, then `sudo docker stop volvo-bifrost && sudo docker rm volvo-bifrost`, then the `docker run` line above with `sudo`.

## Security

This thing will be able to unlock the car. Keep it on the LAN (or Tailscale). **Never port-forward it to the internet**, token or not.
