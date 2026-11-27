import { createHash } from 'crypto';

import { describe, expect, it } from 'vitest';

import { VolvoConfig } from '../../src/config';
import {
    AUTHORIZE_URL,
    TOKEN_URL,
    VolvoAuthError,
    createLoginRequest,
    exchangeCode,
    parseCodeInput,
    refreshTokens,
} from '../../src/volvo/auth';
import { fakeFetch, json } from '../helpers/fakeFetch';

const volvo: VolvoConfig = {
    clientId: 'vid-abc',
    clientSecret: 's3cret',
    vccApiKey: 'key',
    redirectUri: 'https://example.test/cb',
};
const now = () => 1_000_000;

function challengeFor(verifier: string): string {
    return createHash('sha256').update(verifier).digest('base64url');
}

describe('createLoginRequest', () => {
    it('builds a PKCE login URL', () => {
        const req = createLoginRequest(volvo, ['openid', 'energy:state:read']);
        const url = new URL(req.url);
        expect(url.origin + url.pathname).toBe(AUTHORIZE_URL);
        expect(Object.fromEntries(url.searchParams)).toEqual({
            response_type: 'code',
            client_id: 'vid-abc',
            redirect_uri: 'https://example.test/cb',
            scope: 'openid energy:state:read',
            state: req.state,
            code_challenge: challengeFor(req.codeVerifier),
            code_challenge_method: 'S256',
        });
        expect(req.codeVerifier).toMatch(/^[A-Za-z0-9_-]{43,128}$/);

        const other = createLoginRequest(volvo, ['openid']);
        expect(other.state).not.toBe(req.state);
        expect(other.codeVerifier).not.toBe(req.codeVerifier);
    });
});

describe('parseCodeInput', () => {
    it('accepts a bare code with surrounding whitespace', () => {
        expect(parseCodeInput('  abc123 \n', 'st')).toBe('abc123');
    });

    it('accepts the whole callback URL', () => {
        expect(parseCodeInput('https://helloabunai.github.io/volvo-bifrost/callback?code=abc123&state=st', 'st')).toBe('abc123');
    });

    it('rejects a URL from an older login', () => {
        expect(() => parseCodeInput('https://helloabunai.github.io/volvo-bifrost/callback?code=abc123&state=old', 'st')).toThrow(
            'Login state mismatch: paste the code from this login, not an older one',
        );
    });

    it('reports a login error carried in the URL', () => {
        expect(() => parseCodeInput('https://x.test/cb?error=access_denied&error_description=nope', 'st')).toThrow(
            'Volvo login failed: access_denied: nope',
        );
    });

    it('rejects empty input', () => {
        expect(() => parseCodeInput('   ', 'st')).toThrow('No code pasted');
    });

    it('rejects a URL without a code', () => {
        expect(() => parseCodeInput('https://x.test/cb?state=st', 'st')).toThrow('No code in that URL');
    });
});

describe('exchangeCode', () => {
    it('posts the code with PKCE and Basic auth', async () => {
        const { fetchFn, calls } = fakeFetch(() =>
            json(200, { access_token: 'at', refresh_token: 'rt', expires_in: 300, refresh_expires_in: 0, scope: 'openid x' }),
        );
        const tokens = await exchangeCode(volvo, 'c1', 'v'.repeat(43), fetchFn, now);

        expect(calls).toHaveLength(1);
        const [call] = calls;
        expect(call.url).toBe(TOKEN_URL);
        expect(call.method).toBe('POST');
        expect(call.headers.get('authorization')).toBe(`Basic ${Buffer.from('vid-abc:s3cret').toString('base64')}`);
        expect(call.headers.get('content-type')).toBe('application/x-www-form-urlencoded');
        expect(Object.fromEntries(new URLSearchParams(call.body))).toEqual({
            grant_type: 'authorization_code',
            code: 'c1',
            redirect_uri: 'https://example.test/cb',
            code_verifier: 'v'.repeat(43),
        });
        expect(tokens).toEqual({
            accessToken: 'at',
            refreshToken: 'rt',
            expiresAt: 1_300_000,
            refreshExpiresAt: null,
            scope: 'openid x',
            obtainedAt: 1_000_000,
        });
    });

    it('records the refresh token lifetime when Volvo gives one', async () => {
        const { fetchFn } = fakeFetch(() =>
            json(200, { access_token: 'at', refresh_token: 'rt', expires_in: 300, refresh_expires_in: 3600, scope: 'openid' }),
        );
        const tokens = await exchangeCode(volvo, 'c1', 'v'.repeat(43), fetchFn, now);
        expect(tokens.refreshExpiresAt).toBe(4_600_000);
    });
});

describe('refreshTokens', () => {
    it('posts the refresh token and keeps it when Volvo does not rotate it', async () => {
        const { fetchFn, calls } = fakeFetch(() => json(200, { access_token: 'at2', expires_in: 300, scope: 'openid' }));
        const tokens = await refreshTokens(volvo, 'refresh-token-value', fetchFn, now);

        expect(Object.fromEntries(new URLSearchParams(calls[0].body))).toEqual({
            grant_type: 'refresh_token',
            refresh_token: 'refresh-token-value',
        });
        expect(tokens.accessToken).toBe('at2');
        expect(tokens.refreshToken).toBe('refresh-token-value');
    });

    it('uses the rotated refresh token when Volvo sends one', async () => {
        const { fetchFn } = fakeFetch(() =>
            json(200, { access_token: 'at2', refresh_token: 'rt2', expires_in: 300, scope: 'openid' }),
        );
        const tokens = await refreshTokens(volvo, 'refresh-token-value', fetchFn, now);
        expect(tokens.refreshToken).toBe('rt2');
    });
});

describe('token errors', () => {
    it('are typed and leak nothing', async () => {
        const { fetchFn } = fakeFetch(() => json(400, { error: 'invalid_grant', error_description: 'Token is not active' }));
        const error = await refreshTokens(volvo, 'refresh-token-value', fetchFn, now).catch((e: unknown) => e);

        expect(error).toBeInstanceOf(VolvoAuthError);
        expect((error as VolvoAuthError).code).toBe('invalid_grant');
        expect((error as VolvoAuthError).message).toBe('Volvo token request failed: invalid_grant: Token is not active');
        expect((error as VolvoAuthError).message).not.toContain('s3cret');
        expect((error as VolvoAuthError).message).not.toContain('refresh-token-value');
    });

    it('fall back to the HTTP status for non-JSON responses', async () => {
        const { fetchFn } = fakeFetch(() => new Response('<html>bad gateway</html>', { status: 502 }));
        const error = await exchangeCode(volvo, 'c1', 'v'.repeat(43), fetchFn, now).catch((e: unknown) => e);

        expect(error).toBeInstanceOf(VolvoAuthError);
        expect((error as VolvoAuthError).message).toBe('Volvo token request failed: HTTP 502');
        expect((error as VolvoAuthError).code).toBeUndefined();
    });
});
