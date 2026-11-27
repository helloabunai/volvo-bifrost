/*

HTTP API for volvo-bifrost.

Every route requires `Authorization: Bearer <API_TOKEN>` unless it opts out
with route config `{ public: true }`. Unknown routes are not public, so an
unauthenticated caller gets 401 rather than learning which paths exist.

  GET /health    (public) -> {"status": "ok"}
  GET /v1/energy           -> Volvo Energy API state for the car, as Volvo sends it

Volvo-backed routes answer 503 {"error": "Volvo login needed"} when the login
has expired, and 502 when Volvo's API fails.

*/

import { createHash, timingSafeEqual } from 'crypto';

import Fastify, { FastifyBaseLogger, FastifyInstance, FastifyReply } from 'fastify';

import { AppConfig } from './config';
import { VolvoApiError, VolvoClient, VolvoLoginNeededError } from './volvo/client';

// The parts of VolvoClient the routes use (tests pass a fake).
export type VolvoApi = Pick<VolvoClient, 'resolveVin' | 'getEnergyState'>;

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

export function buildServer(config: AppConfig, volvo: VolvoApi, options: ServerOptions = {}): FastifyInstance {
    const app = Fastify({ logger: options.logger ?? false });
    const expected = digest(`Bearer ${config.apiToken}`);

    app.addHook('onRequest', async (request, reply) => {
        if (request.routeOptions.config.public) {
            return;
        }
        if (!timingSafeEqual(digest(request.headers.authorization ?? ''), expected)) {
            request.log.warn(`rejected unauthorized ${request.method} ${request.url}`);
            return reply.code(401).send({ error: 'Unauthorized' });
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

    return app;
}
