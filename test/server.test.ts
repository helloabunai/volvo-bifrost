import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';

import { AppConfig } from '../src/config';
import { VolvoApi, buildServer } from '../src/server';
import { StatusReport } from '../src/status';
import { CommandResult, VolvoApiError, VolvoLoginNeededError } from '../src/volvo/client';

const token = 'a'.repeat(16);
const auth = { authorization: `Bearer ${token}` };
const config: AppConfig = {
    apiToken: token,
    port: 0,
    dataDir: '/unused',
    statusPollMinutes: 10,
    volvo: { clientId: 'vid-x', clientSecret: 's', vccApiKey: 'k', redirectUri: 'https://x.test/cb' },
};
const sampleReport: StatusReport = {
    energy: { batteryLevel: 78, charging: false, pluggedIn: true, updatedAt: '2026-11-27T10:00:00.000Z', stale: false },
    doors: { open: false, updatedAt: '2026-11-27T10:00:00.000Z', stale: false },
    windows: null,
    error: 'windows: Volvo API returned HTTP 500 for GET /connected-vehicle/v2/vehicles/{vin}/windows',
};
const energyState = { batteryChargeLevel: { value: 78, unit: 'percentage' } };

describe('buildServer', () => {
    let app: FastifyInstance;
    let energyCalls: string[];
    let energyResult: () => Promise<unknown>;
    let commandCalls: string[][];
    let commandResult: () => Promise<CommandResult>;
    let statusReport: StatusReport | null;

    beforeEach(() => {
        statusReport = sampleReport;
        energyCalls = [];
        energyResult = async () => energyState;
        commandCalls = [];
        commandResult = async () => ({ status: 'COMPLETED', message: '', durationMs: 1 });
        const volvo: VolvoApi = {
            resolveVin: async () => 'VIN1',
            getEnergyState: async (vin: string) => {
                energyCalls.push(vin);
                return energyResult();
            },
            sendCommand: async (vin, command) => {
                commandCalls.push([vin, command]);
                return commandResult();
            },
        };
        app = buildServer(config, volvo, { report: () => statusReport });
    });

    afterEach(async () => {
        await app.close();
    });

    it('GET /v1/status serves the cached status', async () => {
        const res = await app.inject({ method: 'GET', url: '/v1/status', headers: auth });
        expect(res.statusCode).toBe(200);
        expect(res.json()).toEqual(sampleReport);
        expect(energyCalls).toEqual([]);
    });

    it('GET /v1/status answers 503 before the first poll', async () => {
        statusReport = null;
        const res = await app.inject({ method: 'GET', url: '/v1/status', headers: auth });
        expect(res.statusCode).toBe(503);
        expect(res.json()).toEqual({ error: 'No status yet' });
    });

    it('GET /v1/status needs the bearer token', async () => {
        const res = await app.inject({ method: 'GET', url: '/v1/status' });
        expect(res.statusCode).toBe(401);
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
        // A sentence, so a Shortcut with the wrong token makes Siri say something useful.
        expect(res.headers['content-type']).toMatch(/^text\/plain/);
        expect(res.body).toBe("The API token doesn't match.");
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

    describe('text routes for Siri', () => {
        async function call(method: 'GET' | 'POST', url: string) {
            const res = await app.inject({ method, url, headers: auth });
            expect(res.headers['content-type']).toMatch(/^text\/plain/);
            return { status: res.statusCode, text: res.body };
        }

        it("POST /v1/climate/start starts the climate", async () => {
            expect(await call('POST', '/v1/climate/start')).toEqual({ status: 200, text: "Starting the car's climate." });
            expect(commandCalls).toEqual([['VIN1', 'climatization-start']]);
        });

        it.each([
            ['an empty JSON body', 'application/json', ''],
            ['a JSON body', 'application/json', '{}'],
            ['a form body', 'application/x-www-form-urlencoded', 'a=1'],
        ])('ignores %s from a Shortcut', async (_name, contentType, payload) => {
            const res = await app.inject({
                method: 'POST',
                url: '/v1/climate/start',
                headers: { ...auth, 'content-type': contentType },
                payload,
            });
            expect(res.statusCode).toBe(200);
            expect(res.body).toBe("Starting the car's climate.");
        });

        it('POST /v1/climate/stop stops the climate', async () => {
            expect(await call('POST', '/v1/climate/stop')).toEqual({ status: 200, text: "Stopping the car's climate." });
            expect(commandCalls).toEqual([['VIN1', 'climatization-stop']]);
        });

        it('says when the car does not respond', async () => {
            commandResult = async () => ({ status: 'CONNECTION_FAILURE', message: '', durationMs: 1 });
            expect(await call('POST', '/v1/climate/start')).toEqual({
                status: 502,
                text: "The car didn't respond. It may be asleep or out of signal.",
            });
        });

        it('asks for a login when one is needed', async () => {
            commandResult = async () => {
                throw new VolvoLoginNeededError();
            };
            expect(await call('POST', '/v1/climate/start')).toEqual({
                status: 503,
                text: 'I need a fresh Volvo login before I can do that.',
            });
        });

        it('does not claim a timed-out command failed', async () => {
            commandResult = async () => {
                throw new VolvoApiError('x', 504);
            };
            expect(await call('POST', '/v1/climate/start')).toEqual({
                status: 504,
                text: 'Volvo is taking too long to answer. The car may still do it.',
            });
        });

        it('still speaks when something unexpected breaks', async () => {
            commandResult = async () => {
                throw new Error('boom');
            };
            expect(await call('POST', '/v1/climate/start')).toEqual({
                status: 500,
                text: 'Something went wrong. Check the volvo-bifrost logs.',
            });
        });

        it('GET /v1/summary describes the battery', async () => {
            energyResult = async () => ({
                batteryChargeLevel: { status: 'OK', value: 78 },
                chargerConnectionStatus: { status: 'OK', value: 'DISCONNECTED' },
            });
            expect(await call('GET', '/v1/summary')).toEqual({ status: 200, text: 'Battery 78%, not plugged in.' });
        });

        it('GET /v1/summary asks for a login when one is needed', async () => {
            energyResult = async () => {
                throw new VolvoLoginNeededError();
            };
            expect(await call('GET', '/v1/summary')).toEqual({
                status: 503,
                text: 'I need a fresh Volvo login before I can do that.',
            });
        });

        it.each([
            ['POST', '/v1/climate/start'],
            ['POST', '/v1/climate/stop'],
            ['GET', '/v1/summary'],
        ] as const)('%s %s needs the bearer token', async (method, url) => {
            const res = await app.inject({ method, url });
            expect(res.statusCode).toBe(401);
            expect(commandCalls).toEqual([]);
        });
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
