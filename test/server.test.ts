import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';

import { AppConfig } from '../src/config';
import { VolvoApi, buildServer } from '../src/server';
import { VolvoApiError, VolvoLoginNeededError } from '../src/volvo/client';

const token = 'a'.repeat(16);
const auth = { authorization: `Bearer ${token}` };
const config: AppConfig = {
    apiToken: token,
    port: 0,
    dataDir: '/unused',
    volvo: { clientId: 'vid-x', clientSecret: 's', vccApiKey: 'k', redirectUri: 'https://x.test/cb' },
};
const energyState = { batteryChargeLevel: { value: 78, unit: 'percentage' } };

describe('buildServer', () => {
    let app: FastifyInstance;
    let energyCalls: string[];
    let energyResult: () => Promise<unknown>;

    beforeEach(() => {
        energyCalls = [];
        energyResult = async () => energyState;
        const volvo: VolvoApi = {
            resolveVin: async () => 'VIN1',
            getEnergyState: async (vin: string) => {
                energyCalls.push(vin);
                return energyResult();
            },
        };
        app = buildServer(config, volvo);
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
        const res = await app.inject({ method: 'GET', url: '/anything', headers: auth });
        expect(res.statusCode).toBe(404);
    });

    it('GET /v1/energy returns the energy state', async () => {
        const res = await app.inject({ method: 'GET', url: '/v1/energy', headers: auth });
        expect(res.statusCode).toBe(200);
        expect(res.json()).toEqual(energyState);
        expect(energyCalls).toEqual(['VIN1']);
    });

    it('GET /v1/energy needs the bearer token', async () => {
        const res = await app.inject({ method: 'GET', url: '/v1/energy' });
        expect(res.statusCode).toBe(401);
        expect(energyCalls).toEqual([]);
    });

    it('answers 503 when a Volvo login is needed', async () => {
        energyResult = async () => {
            throw new VolvoLoginNeededError();
        };
        const res = await app.inject({ method: 'GET', url: '/v1/energy', headers: auth });
        expect(res.statusCode).toBe(503);
        expect(res.json()).toEqual({ error: 'Volvo login needed' });
    });

    it('answers 502 on Volvo API errors', async () => {
        energyResult = async () => {
            throw new VolvoApiError('x', 500);
        };
        const res = await app.inject({ method: 'GET', url: '/v1/energy', headers: auth });
        expect(res.statusCode).toBe(502);
        expect(res.json()).toEqual({ error: 'Volvo API error', status: 500 });
    });
});
