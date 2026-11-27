import { describe, expect, it } from 'vitest';

import { DEFAULT_REDIRECT_URI, loadConfig } from '../src/config';

const token = 'a'.repeat(16);
const volvoEnv = { VOLVO_CLIENT_ID: 'vid-abc-123', VOLVO_CLIENT_SECRET: 'secret', VOLVO_VCC_API_KEY: 'key' };

describe('loadConfig', () => {
    it('applies defaults when only required values are set', () => {
        expect(loadConfig({ API_TOKEN: token, ...volvoEnv })).toMatchObject({ apiToken: token, port: 8090, dataDir: '/data' });
    });

    it('trims values', () => {
        expect(loadConfig({ API_TOKEN: ` ${token} `, PORT: ' 9000 ', DATA_DIR: ' /tmp/x ', ...volvoEnv })).toMatchObject({
            apiToken: token,
            port: 9000,
            dataDir: '/tmp/x',
        });
    });

    it('treats blank PORT and DATA_DIR as unset', () => {
        expect(loadConfig({ API_TOKEN: token, PORT: '  ', DATA_DIR: '', ...volvoEnv })).toMatchObject({
            apiToken: token,
            port: 8090,
            dataDir: '/data',
        });
    });

    it('throws when API_TOKEN is missing or blank', () => {
        expect(() => loadConfig({ ...volvoEnv })).toThrow('Missing required environment variable: API_TOKEN');
        expect(() => loadConfig({ API_TOKEN: '   ', ...volvoEnv })).toThrow('Missing required environment variable: API_TOKEN');
    });

    it('rejects API_TOKEN shorter than 16 characters', () => {
        expect(() => loadConfig({ API_TOKEN: 'a'.repeat(15), ...volvoEnv })).toThrow('API_TOKEN must be at least 16 characters');
    });

    it.each(['abc', '0', '65536', '80.5', '-1'])('rejects PORT=%s', (port) => {
        expect(() => loadConfig({ API_TOKEN: token, PORT: port, ...volvoEnv })).toThrow(
            `PORT must be an integer 1-65535, got: ${port}`,
        );
    });

    it('reads Volvo settings with defaults', () => {
        expect(loadConfig({ API_TOKEN: token, ...volvoEnv }).volvo).toEqual({
            clientId: 'vid-abc-123',
            clientSecret: 'secret',
            vccApiKey: 'key',
            vin: undefined,
            redirectUri: DEFAULT_REDIRECT_URI,
        });
    });

    it('reads optional VOLVO_VIN and VOLVO_REDIRECT_URI, trimmed', () => {
        const { volvo } = loadConfig({
            API_TOKEN: token,
            ...volvoEnv,
            VOLVO_VIN: ' YV1TEST ',
            VOLVO_REDIRECT_URI: ' https://x.test/cb ',
        });
        expect(volvo.vin).toBe('YV1TEST');
        expect(volvo.redirectUri).toBe('https://x.test/cb');
    });

    it.each(['VOLVO_CLIENT_ID', 'VOLVO_CLIENT_SECRET', 'VOLVO_VCC_API_KEY'])('requires %s', (name) => {
        expect(() => loadConfig({ API_TOKEN: token, ...volvoEnv, [name]: '' })).toThrow(
            `Missing required environment variable: ${name}`,
        );
    });

    it('rejects legacy dc- client IDs', () => {
        expect(() => loadConfig({ API_TOKEN: token, ...volvoEnv, VOLVO_CLIENT_ID: 'dc-old' })).toThrow(
            /VOLVO_CLIENT_ID .*legacy.*2027-01-31/,
        );
    });

    it('polls the car status every 10 minutes by default', () => {
        expect(loadConfig({ API_TOKEN: token, ...volvoEnv }).statusPollMinutes).toBe(10);
        expect(loadConfig({ API_TOKEN: token, ...volvoEnv, STATUS_POLL_MINUTES: ' 15 ' }).statusPollMinutes).toBe(15);
    });

    it.each(['4', '0', '7.5', 'abc'])('rejects STATUS_POLL_MINUTES=%s', (minutes) => {
        expect(() => loadConfig({ API_TOKEN: token, ...volvoEnv, STATUS_POLL_MINUTES: minutes })).toThrow(
            `STATUS_POLL_MINUTES must be a whole number of at least 5, got: ${minutes}`,
        );
    });
});
