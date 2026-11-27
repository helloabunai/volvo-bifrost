import { mkdtemp, rm } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { VolvoConfig } from '../../src/config';
import { TOKEN_URL, TokenSet } from '../../src/volvo/auth';
import {
    API_BASE_URL,
    VolvoApiError,
    VolvoClient,
    VolvoClientOptions,
    VolvoLoginNeededError,
} from '../../src/volvo/client';
import { TokenStore } from '../../src/volvo/tokenStore';
import { FakeCall, fakeFetch, hang, json } from '../helpers/fakeFetch';

const volvo: VolvoConfig = { clientId: 'vid-abc', clientSecret: 's3cret', vccApiKey: 'key', redirectUri: 'https://example.test/cb' };
const NOW = 1_000_000;
const now = () => NOW;
const VEHICLES_URL = `${API_BASE_URL}/connected-vehicle/v2/vehicles`;

function tokens(overrides: Partial<TokenSet> = {}): TokenSet {
    return {
        accessToken: 'at',
        refreshToken: 'rt',
        expiresAt: NOW + 300_000,
        refreshExpiresAt: null,
        scope: 'openid',
        obtainedAt: NOW,
        ...overrides,
    };
}

const refreshed = { access_token: 'at2', refresh_token: 'rt2', expires_in: 300, refresh_expires_in: 3600 };
const twoVehicles = { data: [{ vin: 'VIN1' }, { vin: 'VIN2' }] };

describe('VolvoClient', () => {
    let dir: string;
    let store: TokenStore;
    let logs: string[];

    beforeEach(async () => {
        dir = await mkdtemp(join(tmpdir(), 'bifrost-client-'));
        store = new TokenStore(dir);
        logs = [];
    });

    afterEach(async () => {
        await rm(dir, { recursive: true, force: true });
    });

    function makeClient(
        handler: (call: FakeCall) => Response | Promise<Response>,
        config: VolvoConfig = volvo,
        options: VolvoClientOptions = {},
    ) {
        const { fetchFn, calls } = fakeFetch(handler);
        const client = new VolvoClient(config, store, { fetchFn, now, log: (message) => logs.push(message), ...options });
        const tokenCalls = () => calls.filter((call) => call.url === TOKEN_URL);
        const apiCalls = () => calls.filter((call) => call.url !== TOKEN_URL);
        return { client, calls, tokenCalls, apiCalls };
    }

    it('sends the bearer token and VCC key', async () => {
        await store.save(tokens());
        const { client, calls } = makeClient(() => json(200, twoVehicles));

        expect(await client.listVehicles()).toEqual(['VIN1', 'VIN2']);
        expect(calls).toHaveLength(1);
        expect(calls[0].url).toBe(VEHICLES_URL);
        expect(calls[0].headers.get('authorization')).toBe('Bearer at');
        expect(calls[0].headers.get('vcc-api-key')).toBe('key');
    });

    it('gets the energy state as-is', async () => {
        await store.save(tokens());
        const state = { batteryChargeLevel: { status: 'OK', value: 78, unit: 'percentage' } };
        const { client, calls } = makeClient(() => json(200, state));

        expect(await client.getEnergyState('VIN1')).toEqual(state);
        expect(calls[0].url).toBe(`${API_BASE_URL}/energy/v2/vehicles/VIN1/state`);
    });

    it('gets the doors as-is', async () => {
        await store.save(tokens());
        const doors = { data: { frontLeftDoor: { value: 'CLOSED', timestamp: 't' } } };
        const { client, calls } = makeClient(() => json(200, doors));

        expect(await client.getDoors('VIN1')).toEqual(doors);
        expect(calls[0].url).toBe(`${API_BASE_URL}/connected-vehicle/v2/vehicles/VIN1/doors`);
    });

    it('gets the windows as-is', async () => {
        await store.save(tokens());
        const windows = { data: { sunroof: { value: 'UNSPECIFIED', timestamp: 't' } } };
        const { client, calls } = makeClient(() => json(200, windows));

        expect(await client.getWindows('VIN1')).toEqual(windows);
        expect(calls[0].url).toBe(`${API_BASE_URL}/connected-vehicle/v2/vehicles/VIN1/windows`);
    });

    it('keeps the VIN out of window errors', async () => {
        await store.save(tokens());
        const { client } = makeClient(() => json(500, {}));
        await expect(client.getWindows('VIN1')).rejects.toThrow(
            'Volvo API returned HTTP 500 for GET /connected-vehicle/v2/vehicles/{vin}/windows',
        );
    });

    it('needs a login when there are no tokens', async () => {
        const { client } = makeClient(() => json(200, twoVehicles));
        await expect(client.listVehicles()).rejects.toBeInstanceOf(VolvoLoginNeededError);
    });

    it('refreshes with under 60 s left and saves the new refresh token first', async () => {
        await store.save(tokens({ expiresAt: NOW + 59_000 }));
        const { client, tokenCalls, apiCalls } = makeClient((call) =>
            call.url === TOKEN_URL ? json(200, refreshed) : json(200, twoVehicles),
        );

        await client.listVehicles();
        expect(tokenCalls()).toHaveLength(1);
        expect(apiCalls()[0].headers.get('authorization')).toBe('Bearer at2');
        expect((await new TokenStore(dir).load())?.refreshToken).toBe('rt2');
    });

    it('does not refresh with 61 s left', async () => {
        await store.save(tokens({ expiresAt: NOW + 61_000 }));
        const { client, tokenCalls } = makeClient((call) =>
            call.url === TOKEN_URL ? json(200, refreshed) : json(200, twoVehicles),
        );

        await client.listVehicles();
        expect(tokenCalls()).toHaveLength(0);
    });

    it('refreshes once for parallel calls', async () => {
        await store.save(tokens({ expiresAt: NOW + 1_000 }));
        const { client, tokenCalls } = makeClient((call) =>
            call.url === TOKEN_URL ? json(200, refreshed) : json(200, twoVehicles),
        );

        await Promise.all([client.listVehicles(), client.listVehicles()]);
        expect(tokenCalls()).toHaveLength(1);
    });

    it('logs refresh lifetimes without secrets', async () => {
        await store.save(tokens({ expiresAt: NOW + 1_000 }));
        const first = makeClient((call) => (call.url === TOKEN_URL ? json(200, refreshed) : json(200, twoVehicles)));
        await first.client.listVehicles();

        await store.save(tokens({ expiresAt: NOW + 1_000 }));
        const second = makeClient((call) =>
            call.url === TOKEN_URL ? json(200, { ...refreshed, refresh_expires_in: 0 }) : json(200, twoVehicles),
        );
        await second.client.listVehicles();

        expect(logs).toEqual([
            'Volvo tokens refreshed: access valid 300s, refresh valid 3600s',
            'Volvo tokens refreshed: access valid 300s, refresh expiry not given',
        ]);
        for (const line of logs) {
            expect(line).not.toContain('at2');
            expect(line).not.toContain('rt2');
        }
    });

    it('turns invalid_grant into login needed', async () => {
        await store.save(tokens({ expiresAt: NOW + 1_000 }));
        const { client } = makeClient((call) =>
            call.url === TOKEN_URL
                ? json(400, { error: 'invalid_grant', error_description: 'Token is not active' })
                : json(200, twoVehicles),
        );

        await expect(client.listVehicles()).rejects.toBeInstanceOf(VolvoLoginNeededError);
        expect(logs.some((line) => /Volvo login needed/.test(line))).toBe(true);
    });

    it('retries once after a 401', async () => {
        await store.save(tokens());
        let apiCount = 0;
        const { client, tokenCalls } = makeClient((call) => {
            if (call.url === TOKEN_URL) {
                return json(200, refreshed);
            }
            apiCount += 1;
            return apiCount === 1 ? json(401, {}) : json(200, twoVehicles);
        });

        expect(await client.listVehicles()).toEqual(['VIN1', 'VIN2']);
        expect(tokenCalls()).toHaveLength(1);
    });

    it('gives up after a second 401', async () => {
        await store.save(tokens());
        const { client } = makeClient((call) => (call.url === TOKEN_URL ? json(200, refreshed) : json(401, {})));

        const error = await client.listVehicles().catch((e: unknown) => e);
        expect(error).toBeInstanceOf(VolvoApiError);
        expect((error as VolvoApiError).status).toBe(401);
    });

    it('reports other API failures', async () => {
        await store.save(tokens());
        const { client } = makeClient(() => json(500, {}));

        const error = await client.listVehicles().catch((e: unknown) => e);
        expect(error).toBeInstanceOf(VolvoApiError);
        expect((error as VolvoApiError).status).toBe(500);
        expect((error as VolvoApiError).message).toBe('Volvo API returned HTTP 500 for GET /connected-vehicle/v2/vehicles');
    });

    it('times out a hung API call', async () => {
        await store.save(tokens());
        const { client } = makeClient(hang, volvo, { timeoutMs: 20 });

        const error = await client.listVehicles().catch((e: unknown) => e);
        expect(error).toBeInstanceOf(VolvoApiError);
        expect((error as VolvoApiError).status).toBe(504);
        expect((error as VolvoApiError).message).toBe('Volvo API timed out for GET /connected-vehicle/v2/vehicles');
    });

    it('times out a hung token refresh and recovers on the next call', async () => {
        await store.save(tokens({ expiresAt: NOW + 1_000 }));
        let tokenEndpointUp = false;
        const { client } = makeClient(
            (call) => {
                if (call.url === TOKEN_URL) {
                    return tokenEndpointUp ? json(200, refreshed) : hang(call);
                }
                return json(200, twoVehicles);
            },
            volvo,
            { timeoutMs: 20 },
        );

        const error = await client.listVehicles().catch((e: unknown) => e);
        expect(error).toBeInstanceOf(VolvoApiError);
        expect((error as VolvoApiError).status).toBe(504);
        expect((error as VolvoApiError).message).toBe('Volvo token refresh timed out');

        tokenEndpointUp = true;
        expect(await client.listVehicles()).toEqual(['VIN1', 'VIN2']);
    });

    describe('sendCommand', () => {
        const COMMAND_URL = `${API_BASE_URL}/connected-vehicle/v2/vehicles/VIN1/commands/climatization-start`;
        const COMMAND_LABEL = '/connected-vehicle/v2/vehicles/{vin}/commands/climatization-start';
        const completed = { data: { vin: 'VIN1', invokeStatus: 'COMPLETED', message: '' } };

        it('posts {} as JSON and returns the invoke status', async () => {
            await store.save(tokens());
            let clock = NOW;
            const { client, calls } = makeClient(
                () => {
                    clock += 8_200;
                    return json(200, completed);
                },
                volvo,
                { now: () => clock },
            );

            expect(await client.sendCommand('VIN1', 'climatization-start')).toEqual({
                status: 'COMPLETED',
                message: '',
                durationMs: 8_200,
            });
            expect(calls).toHaveLength(1);
            expect(calls[0].method).toBe('POST');
            expect(calls[0].url).toBe(COMMAND_URL);
            expect(calls[0].body).toBe('{}');
            expect(calls[0].headers.get('content-type')).toBe('application/json');
            expect(calls[0].headers.get('authorization')).toBe('Bearer at');
            expect(calls[0].headers.get('vcc-api-key')).toBe('key');
            expect(logs).toContain('Volvo command climatization-start: COMPLETED in 8.2s');
        });

        it('retries without a body after a 415', async () => {
            await store.save(tokens());
            let count = 0;
            const { client, calls } = makeClient(() => {
                count += 1;
                return count === 1 ? json(415, {}) : json(200, completed);
            });

            expect((await client.sendCommand('VIN1', 'climatization-start')).status).toBe('COMPLETED');
            expect(calls).toHaveLength(2);
            expect(calls[1].body).toBe('');
            expect(calls[1].headers.get('content-type')).toBeNull();
        });

        it('treats 422 as an unknown outcome', async () => {
            await store.save(tokens());
            const { client } = makeClient(() => json(422, {}));
            expect((await client.sendCommand('VIN1', 'climatization-stop')).status).toBe('UNKNOWN');
        });

        it('treats a missing invokeStatus as unknown', async () => {
            await store.save(tokens());
            const { client } = makeClient(() => json(200, { data: {} }));
            expect((await client.sendCommand('VIN1', 'climatization-start')).status).toBe('UNKNOWN');
        });

        it('reports other failures without the VIN', async () => {
            await store.save(tokens());
            const { client } = makeClient(() => json(500, {}));

            const error = await client.sendCommand('VIN1', 'climatization-start').catch((e: unknown) => e);
            expect(error).toBeInstanceOf(VolvoApiError);
            expect((error as VolvoApiError).message).toBe(`Volvo API returned HTTP 500 for POST ${COMMAND_LABEL}`);
        });

        it('uses the command timeout', async () => {
            await store.save(tokens());
            const { client } = makeClient(hang, volvo, { commandTimeoutMs: 20 });

            const error = await client.sendCommand('VIN1', 'climatization-start').catch((e: unknown) => e);
            expect(error).toBeInstanceOf(VolvoApiError);
            expect((error as VolvoApiError).status).toBe(504);
            expect((error as VolvoApiError).message).toBe(`Volvo API timed out for POST ${COMMAND_LABEL}`);
        });
    });

    it('keeps the VIN out of error messages', async () => {
        await store.save(tokens());
        const { client } = makeClient(() => json(500, {}));

        await expect(client.getEnergyState('YV1SECRETVIN12345')).rejects.toThrow(
            'Volvo API returned HTTP 500 for GET /energy/v2/vehicles/{vin}/state',
        );
    });

    it('uses a new login written by another process', async () => {
        await store.save(tokens());
        const { client, apiCalls } = makeClient(() => json(200, twoVehicles));

        await client.listVehicles();
        await new TokenStore(dir).save(tokens({ accessToken: 'fresh' }));
        await client.listVehicles();
        expect(apiCalls()[1].headers.get('authorization')).toBe('Bearer fresh');
    });

    describe('resolveVin', () => {
        it('uses VOLVO_VIN without calling Volvo', async () => {
            const { client, calls } = makeClient(() => json(200, twoVehicles), { ...volvo, vin: 'MYVIN' });
            expect(await client.resolveVin()).toBe('MYVIN');
            expect(calls).toHaveLength(0);
        });

        it('uses the only vehicle on the account', async () => {
            await store.save(tokens());
            const { client } = makeClient(() => json(200, { data: [{ vin: 'ONLY' }] }));
            expect(await client.resolveVin()).toBe('ONLY');
        });

        it('fails when the account has no vehicles', async () => {
            await store.save(tokens());
            const { client } = makeClient(() => json(200, { data: [] }));
            await expect(client.resolveVin()).rejects.toThrow('No vehicles on this Volvo account');
        });

        it('fails when the account has several vehicles', async () => {
            await store.save(tokens());
            const { client } = makeClient(() => json(200, twoVehicles));
            await expect(client.resolveVin()).rejects.toThrow('Account has 2 vehicles; set VOLVO_VIN to choose one');
        });
    });
});
