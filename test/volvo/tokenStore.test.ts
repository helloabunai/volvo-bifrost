import { mkdtemp, readdir, rm, stat, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { TokenSet } from '../../src/volvo/auth';
import { TokenStore } from '../../src/volvo/tokenStore';

function tokens(overrides: Partial<TokenSet> = {}): TokenSet {
    return {
        accessToken: 'at',
        refreshToken: 'rt',
        expiresAt: 1_300_000,
        refreshExpiresAt: null,
        scope: 'openid',
        obtainedAt: 1_000_000,
        ...overrides,
    };
}

describe('TokenStore', () => {
    let dir: string;

    beforeEach(async () => {
        dir = await mkdtemp(join(tmpdir(), 'bifrost-tokens-'));
    });

    afterEach(async () => {
        await rm(dir, { recursive: true, force: true });
    });

    it('returns null when there is no token file', async () => {
        expect(await new TokenStore(dir).load()).toBeNull();
    });

    it('round-trips a saved TokenSet', async () => {
        await new TokenStore(dir).save(tokens());
        expect(await new TokenStore(dir).load()).toEqual(tokens());
    });

    it('writes the file with mode 0600', async () => {
        const store = new TokenStore(dir);
        await store.save(tokens());
        expect((await stat(store.path)).mode & 0o777).toBe(0o600);
    });

    it('leaves no temp files behind', async () => {
        await new TokenStore(dir).save(tokens());
        expect(await readdir(dir)).toEqual(['volvo-tokens.json']);
    });

    it('picks up tokens saved by another process', async () => {
        const a = new TokenStore(dir);
        const b = new TokenStore(dir);
        await a.save(tokens({ accessToken: 'first' }));
        await a.load();
        await b.save(tokens({ accessToken: 'second' }));
        expect(await a.load()).toEqual(tokens({ accessToken: 'second' }));
    });

    it('rejects a corrupt file', async () => {
        const store = new TokenStore(dir);
        await writeFile(store.path, '{nope');
        await expect(store.load()).rejects.toThrow(/^Token file .+ is unreadable: /);
    });
});
