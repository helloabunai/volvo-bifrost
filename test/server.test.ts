import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';

import { buildServer } from '../src/server';

const token = 'a'.repeat(16);

describe('buildServer', () => {
    let app: FastifyInstance;

    beforeEach(() => {
        app = buildServer({ apiToken: token, port: 0, dataDir: '/unused' });
    });

    afterEach(async () => {
        await app.close();
    });

    it('GET /health is public', async () => {
        const res = await app.inject({ method: 'GET', url: '/health' });
        expect(res.statusCode).toBe(200);
        expect(res.json()).toEqual({ status: 'ok' });
    });

    it.each([
        ['missing header', undefined],
        ['wrong scheme', `Basic ${token}`],
        ['wrong token, same length', `Bearer ${'b'.repeat(16)}`],
        ['wrong token, different length', 'Bearer short'],
        ['bare token', token],
    ])('rejects %s with 401', async (_name, authorization) => {
        const res = await app.inject({
            method: 'GET',
            url: '/anything',
            headers: authorization ? { authorization } : {},
        });
        expect(res.statusCode).toBe(401);
        expect(res.json()).toEqual({ error: 'Unauthorized' });
    });

    it('returns 404 for unknown routes only once authenticated', async () => {
        const res = await app.inject({ method: 'GET', url: '/anything', headers: { authorization: `Bearer ${token}` } });
        expect(res.statusCode).toBe(404);
    });
});
