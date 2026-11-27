import { describe, expect, it } from 'vitest';

import { loadConfig } from '../src/config';

const token = 'a'.repeat(16);

describe('loadConfig', () => {
    it('applies defaults when only API_TOKEN is set', () => {
        expect(loadConfig({ API_TOKEN: token })).toEqual({ apiToken: token, port: 8090, dataDir: '/data' });
    });

    it('trims values', () => {
        expect(loadConfig({ API_TOKEN: ` ${token} `, PORT: ' 9000 ', DATA_DIR: ' /tmp/x ' })).toEqual({
            apiToken: token,
            port: 9000,
            dataDir: '/tmp/x',
        });
    });

    it('treats blank PORT and DATA_DIR as unset', () => {
        expect(loadConfig({ API_TOKEN: token, PORT: '  ', DATA_DIR: '' })).toEqual({
            apiToken: token,
            port: 8090,
            dataDir: '/data',
        });
    });

    it('throws when API_TOKEN is missing or blank', () => {
        expect(() => loadConfig({})).toThrow('Missing required environment variable: API_TOKEN');
        expect(() => loadConfig({ API_TOKEN: '   ' })).toThrow('Missing required environment variable: API_TOKEN');
    });

    it('rejects API_TOKEN shorter than 16 characters', () => {
        expect(() => loadConfig({ API_TOKEN: 'a'.repeat(15) })).toThrow('API_TOKEN must be at least 16 characters');
    });

    it.each(['abc', '0', '65536', '80.5', '-1'])('rejects PORT=%s', (port) => {
        expect(() => loadConfig({ API_TOKEN: token, PORT: port })).toThrow(`PORT must be an integer 1-65535, got: ${port}`);
    });
});
