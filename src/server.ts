/*

HTTP API for volvo-bifrost.

Every route requires `Authorization: Bearer <API_TOKEN>` unless it opts out
with route config `{ public: true }`. Unknown routes are not public, so an
unauthenticated caller gets 401 rather than learning which paths exist.

  GET  /health    (public) -> {"status": "ok"}
  GET  /v1/energy           -> Volvo Energy API state for the car, as Volvo sends it (JSON)
  POST /v1/climate/start    -> plain-text sentence for Siri, e.g. "Starting the car's climate."
  POST /v1/climate/stop     -> plain-text sentence for Siri
  GET  /v1/summary          -> plain-text sentence, e.g. "Battery 100%, 37 km electric range, plugged in, charging done."
  GET  /v1/status           -> cached car status for Home tiles (JSON, see status.ts); never calls Volvo

/v1/energy answers 503 {"error": "Volvo login needed"} when the login has
expired, and 502 when Volvo's API fails. The plain-text routes always answer
with a sentence (see speech.ts), whatever goes wrong.

*/

import { createHash, timingSafeEqual } from 'crypto';

import Fastify, { FastifyBaseLogger, FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';

import { AppConfig } from './config';
import { Reply, climateReply, errorReply, summarize } from './speech';
import { StatusReader } from './status';
import { VolvoApiError, VolvoClient, VolvoLoginNeededError } from './volvo/client';

// The parts of VolvoClient the routes use (tests pass a fake).
export type VolvoApi = Pick<VolvoClient, 'resolveVin' | 'getEnergyState' | 'sendCommand'>;

declare module 'fastify' {
    interface FastifyContextConfig {
        // Skip the bearer token check for this route.
        public?: boolean;
    }
}

export interface ServerOptions {
    logger?: boolean;
}

// Hash both sides so timingSafeEqual always compares equal-length buffers:
// it throws on a length mismatch, and the raw lengths would leak the token length anyway.
function digest(value: string): Buffer {
    return createHash('sha256').update(value).digest();
}

// Turn Volvo failures into clear HTTP answers; anything else stays a 500.
function sendVolvoError(error: unknown, reply: FastifyReply, log: FastifyBaseLogger): FastifyReply {
    if (error instanceof VolvoLoginNeededError) {
        return reply.code(503).send({ error: 'Volvo login needed' });
    }
    if (error instanceof VolvoApiError) {
        log.warn(error.message);
        return reply.code(502).send({ error: 'Volvo API error', status: error.status });
    }
    throw error;
}

function sendText(reply: FastifyReply, { httpStatus, text }: Reply): FastifyReply {
    return reply.code(httpStatus).type('text/plain; charset=utf-8').send(text);
}

// Siri gets a sentence whatever went wrong; the logs get the detail.
function speakError(error: unknown, kind: 'command' | 'read', request: FastifyRequest, reply: FastifyReply): FastifyReply {
    const spoken = errorReply(error, kind);
    if (error instanceof VolvoApiError) {
        request.log.warn(error.message);
    } else if (spoken.httpStatus === 500) {
        request.log.error(error);
    }
    return sendText(reply, spoken);
}

export function buildServer(
    config: AppConfig,
    volvo: VolvoApi,
    status: StatusReader,
    options: ServerOptions = {},
): FastifyInstance {
    const app = Fastify({ logger: options.logger ?? false });
    const expected = digest(`Bearer ${config.apiToken}`);

    // No route reads a request body. Shortcuts may still send one (empty JSON, form fields), and
    // Fastify's default parsers would reject those with a JSON error Siri can't speak, so ignore bodies.
    app.removeAllContentTypeParsers();
    app.addContentTypeParser('*', (_request, _payload, done) => done(null, undefined));

    app.addHook('onRequest', async (request, reply) => {
        if (request.routeOptions.config.public) {
            return;
        }
        if (!timingSafeEqual(digest(request.headers.authorization ?? ''), expected)) {
            request.log.warn(`rejected unauthorized ${request.method} ${request.url}`);
            // Plain text so a Shortcut with the wrong token gets a sentence Siri can say.
            return sendText(reply, { httpStatus: 401, text: "The API token doesn't match." });
        }
    });

    app.get('/health', { config: { public: true } }, async () => ({ status: 'ok' }));

    app.get('/v1/energy', async (request, reply) => {
        try {
            return await volvo.getEnergyState(await volvo.resolveVin());
        } catch (error) {
            return sendVolvoError(error, reply, request.log);
        }
    });

    for (const action of ['start', 'stop'] as const) {
        app.post(`/v1/climate/${action}`, async (request, reply) => {
            try {
                const vin = await volvo.resolveVin();
                const result = await volvo.sendCommand(vin, action === 'start' ? 'climatization-start' : 'climatization-stop');
                return sendText(reply, climateReply(action, result.status));
            } catch (error) {
                return speakError(error, 'command', request, reply);
            }
        });
    }

    app.get('/v1/status', async (_request, reply) => {
        const report = status.report();
        return report ?? reply.code(503).send({ error: 'No status yet' });
    });

    app.get('/v1/summary', async (request, reply) => {
        try {
            const state = await volvo.getEnergyState(await volvo.resolveVin());
            return sendText(reply, { httpStatus: 200, text: summarize(state) });
        } catch (error) {
            return speakError(error, 'read', request, reply);
        }
    });

    return app;
}
