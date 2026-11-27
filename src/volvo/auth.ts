/*

Volvo ID (OAuth 2.0 authorization code + PKCE) for volvo-bifrost.

  createLoginRequest -> URL to open in a browser, plus the state/verifier to keep
  parseCodeInput     -> the code from whatever was pasted (bare code or callback URL)
  exchangeCode       -> code -> tokens
  refreshTokens      -> refresh token -> fresh tokens (Volvo may rotate the refresh token)

Error messages never include tokens or the client secret.

*/

import { createHash, randomBytes } from 'crypto';

import { VolvoConfig } from '../config';

export const AUTHORIZE_URL = 'https://auth.volvocars.com/realms/volvocars/protocol/openid-connect/auth';
export const TOKEN_URL = 'https://auth.volvocars.com/realms/volvocars/protocol/openid-connect/token';
// Every Volvo request gives up after this long, so a hung connection can't stall callers forever.
export const REQUEST_TIMEOUT_MS = 30_000;

// All times are epoch milliseconds.
export interface TokenSet {
    accessToken: string;
    refreshToken: string;
    expiresAt: number;
    // null when Volvo doesn't say how long the refresh token lasts.
    refreshExpiresAt: number | null;
    // Space-separated scopes Volvo granted.
    scope: string;
    obtainedAt: number;
}

export interface LoginRequest {
    url: string;
    state: string;
    codeVerifier: string;
}

export class VolvoAuthError extends Error {
    // The OAuth `error` value, e.g. 'invalid_grant', when Volvo sent one.
    readonly code?: string;

    constructor(message: string, code?: string) {
        super(message);
        this.name = 'VolvoAuthError';
        this.code = code;
    }
}

export function createLoginRequest(volvo: VolvoConfig, scopes: readonly string[]): LoginRequest {
    const state = randomBytes(16).toString('base64url');
    // 64 random bytes -> 86 base64url chars, inside PKCE's 43-128 range.
    const codeVerifier = randomBytes(64).toString('base64url');
    const params = new URLSearchParams({
        response_type: 'code',
        client_id: volvo.clientId,
        redirect_uri: volvo.redirectUri,
        scope: scopes.join(' '),
        state,
        code_challenge: createHash('sha256').update(codeVerifier).digest('base64url'),
        code_challenge_method: 'S256',
    });
    return { url: `${AUTHORIZE_URL}?${params.toString()}`, state, codeVerifier };
}

export function parseCodeInput(input: string, expectedState: string): string {
    const trimmed = input.trim();
    if (trimmed === '') {
        throw new Error('No code pasted');
    }
    if (!/^https?:\/\//i.test(trimmed)) {
        return trimmed;
    }

    const params = new URL(trimmed).searchParams;
    const error = params.get('error');
    if (error) {
        const description = params.get('error_description');
        throw new Error(`Volvo login failed: ${error}${description ? `: ${description}` : ''}`);
    }
    const state = params.get('state');
    if (state !== null && state !== expectedState) {
        throw new Error('Login state mismatch: paste the code from this login, not an older one');
    }
    const code = params.get('code');
    if (!code) {
        throw new Error('No code in that URL');
    }
    return code;
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null;
}

async function requestTokens(
    volvo: VolvoConfig,
    form: Record<string, string>,
    fetchFn: typeof fetch,
    timeoutMs: number,
): Promise<Record<string, unknown>> {
    const credentials = Buffer.from(`${volvo.clientId}:${volvo.clientSecret}`).toString('base64');
    const response = await fetchFn(TOKEN_URL, {
        method: 'POST',
        signal: AbortSignal.timeout(timeoutMs),
        headers: {
            authorization: `Basic ${credentials}`,
            'content-type': 'application/x-www-form-urlencoded',
            accept: 'application/json',
        },
        body: new URLSearchParams(form).toString(),
    });

    let body: unknown;
    try {
        body = JSON.parse(await response.text());
    } catch {
        body = undefined;
    }

    if (!response.ok) {
        const code = isRecord(body) && typeof body.error === 'string' ? body.error : undefined;
        const description = isRecord(body) && typeof body.error_description === 'string' ? body.error_description : undefined;
        const detail = code ? `${code}${description ? `: ${description}` : ''}` : `HTTP ${response.status}`;
        throw new VolvoAuthError(`Volvo token request failed: ${detail}`, code);
    }
    if (!isRecord(body) || typeof body.access_token !== 'string' || typeof body.expires_in !== 'number') {
        throw new VolvoAuthError('Volvo token response was missing access_token or expires_in');
    }
    return body;
}

function toTokenSet(body: Record<string, unknown>, refreshToken: string, obtainedAt: number): TokenSet {
    const refreshExpiresIn = typeof body.refresh_expires_in === 'number' ? body.refresh_expires_in : 0;
    return {
        accessToken: body.access_token as string,
        refreshToken,
        expiresAt: obtainedAt + (body.expires_in as number) * 1000,
        refreshExpiresAt: refreshExpiresIn > 0 ? obtainedAt + refreshExpiresIn * 1000 : null,
        scope: typeof body.scope === 'string' ? body.scope : '',
        obtainedAt,
    };
}

export async function exchangeCode(
    volvo: VolvoConfig,
    code: string,
    codeVerifier: string,
    fetchFn: typeof fetch = fetch,
    now: () => number = Date.now,
    timeoutMs: number = REQUEST_TIMEOUT_MS,
): Promise<TokenSet> {
    const body = await requestTokens(
        volvo,
        { grant_type: 'authorization_code', code, redirect_uri: volvo.redirectUri, code_verifier: codeVerifier },
        fetchFn,
        timeoutMs,
    );
    if (typeof body.refresh_token !== 'string') {
        throw new VolvoAuthError('Volvo did not return a refresh token');
    }
    return toTokenSet(body, body.refresh_token, now());
}

export async function refreshTokens(
    volvo: VolvoConfig,
    refreshToken: string,
    fetchFn: typeof fetch = fetch,
    now: () => number = Date.now,
    timeoutMs: number = REQUEST_TIMEOUT_MS,
): Promise<TokenSet> {
    const body = await requestTokens(
        volvo,
        { grant_type: 'refresh_token', refresh_token: refreshToken },
        fetchFn,
        timeoutMs,
    );
    // Keep the current refresh token if Volvo didn't rotate it.
    return toTokenSet(body, typeof body.refresh_token === 'string' ? body.refresh_token : refreshToken, now());
}
