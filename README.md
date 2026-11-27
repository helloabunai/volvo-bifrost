# volvo-bifrost

"Hey Siri, warm up the car." A small REST API in front of Volvo's [Connected Vehicle](https://developer.volvocars.com/apis/connected-vehicle/v2/overview) and Energy APIs, for Siri Shortcuts. Personal use only. If you take it onto your own docker host then good luck have fun. I am not exposing anything related to the application created on the volvo API developer portal, make your own.

## Configuration

Copy `.env.example` to `.env.local` and fill it in.

| Variable | Required | Default |
| --- | --- | --- |
| `API_TOKEN` | yes | – (`openssl rand -hex 24`) this token must match between client (siri shortcuts) and host (docker server)|
| `VOLVO_CLIENT_ID` | yes | none, get from your own volvo developer account |
| `VOLVO_CLIENT_SECRET` | yes | same as above |
| `VOLVO_VCC_API_KEY` | yes | same as above |
| `VOLVO_VIN` | no | not required if only one car in account, required if multiple cars (for specific control) |
| `VOLVO_REDIRECT_URI` | no | oauth callback for volvo dev app, which is your responsibility |
| `PORT` | no | `8090` |
| `DATA_DIR` | no | `/data` (use e.g. `./data` for local dev) |
| `STATUS_POLL_MINUTES` | no | `10` (minimum 5): how often battery, doors and windows are read from Volvo for the Home tiles |

## Run

Local:

```
npm install
npm run login      # Volvo login: open the link, paste the code from the callback page
npm run dev
npm test
```

On the docker host:

```
docker compose up -d --build
docker exec -it volvo-bifrost node dist/login.js     # Volvo login, once (again if Siri asks for a fresh login)
```

The container only listens on `127.0.0.1:8090`.

## API

Every route except `/health` needs `Authorization: Bearer <API_TOKEN>`.

| Route | Answers |
| --- | --- |
| `GET /health` | `{"status": "ok"}` |
| `POST /v1/climate/start` | A sentence for Siri |
| `POST /v1/climate/stop` | A sentence for Siri |
| `GET /v1/summary` | A sentence for Siri (battery, range, charging) |
| `GET /v1/energy` | Volvo's Energy API state as JSON |
| `GET /v1/status` | Cached car status (JSON) for the Home tiles; never calls Volvo |

## Siri Shortcuts

One Shortcut per phrase. more endpoints in the future.

| Shortcut | Method | URL |
| --- | --- | --- |
| Warm up the car | POST | `https://your-docker-host/v1/climate/start` |
| Stop warming the car | POST | `https://your-docker-host/v1/climate/stop` |
| How's the car | GET | `https://your-docker-host/v1/summary` |

Actions: "Get contents of URL" (method as above, header `Authorization: Bearer <API_TOKEN>`), then "Speak Text" with "Contents of URL".

## Home tiles

A private Homebridge plugin in `homebridge-plugin/` (never published) adds four read-only tiles: Battery (shown as humidity %), Charger, Doors, Windows.

```
cd homebridge-plugin && npm ci && npm run build && npm pack
npm install --save /path/to/homebridge-volvo-bifrost-<version>.tgz  # on the Homebridge host, in its storage dir; then restart Homebridge
```

Configure it in the Homebridge UI with the service URL and `API_TOKEN`. It's not published so if it ever claims there's an update, someone else made a published package with the same name (so don't update there).

## Remote access

Via a reverse HTTPS proxy in front of `127.0.0.1:8090`. If you use one, host and configure it however you like.
