/*

HTTP API for volvo-bifrost.

Every route requires `Authorization: Bearer <API_TOKEN>` unless it opts out
with route config `{ public: true }`. Unknown routes are not public, so an
unauthenticated caller gets 401 rather than learning which paths exist.

  GET /health    (public) -> {"status": "ok"}

*/

import { createHash, timingSafeEqual } from 'crypto';

import Fastify, { FastifyInstance } from 'fastify';

import { AppConfig } from './config';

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

export function buildServer(config: AppConfig, options: ServerOptions = {}): FastifyInstance {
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

    return app;
}
