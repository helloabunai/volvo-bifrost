/*

Small client for Volvo's Connected Vehicle and Energy APIs.

Every call sends the access token and the VCC API key. Tokens come from the
TokenStore and are refreshed when they have under a minute left (one refresh at
a time, saved to disk before use, since Volvo may rotate the refresh token).
A 401 triggers one forced refresh and retry. When Volvo refuses the refresh
token, calls fail with VolvoLoginNeededError until someone runs the login command.

Errors and logs never include tokens or the VIN.

*/

import { VolvoConfig } from '../config';
import { REQUEST_TIMEOUT_MS, TokenSet, VolvoAuthError, refreshTokens } from './auth';
import { TokenStore } from './tokenStore';

export const API_BASE_URL = 'https://api.volvocars.com';

const REFRESH_MARGIN_MS = 60_000;

export class VolvoLoginNeededError extends Error {
    constructor() {
        super('Volvo login needed: run node dist/login.js');
        this.name = 'VolvoLoginNeededError';
    }
}

export class VolvoApiError extends Error {
    readonly status: number;

    constructor(message: string, status: number) {
        super(message);
        this.name = 'VolvoApiError';
        this.status = status;
    }
}

export interface VolvoClientOptions {
    fetchFn?: typeof fetch;
    now?: () => number;
    log?: (message: string) => void;
    // Per-request timeout; defaults to REQUEST_TIMEOUT_MS (30 s).
    timeoutMs?: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null;
}

// fetch rejects with a DOMException named TimeoutError when AbortSignal.timeout fires.
function isTimeout(error: unknown): boolean {
    return isRecord(error) && error.name === 'TimeoutError';
}

function describeRefreshWindow(tokens: TokenSet): string {
    return tokens.refreshExpiresAt === null
        ? 'refresh expiry not given'
        : `refresh valid ${Math.round((tokens.refreshExpiresAt - tokens.obtainedAt) / 1000)}s`;
}

export class VolvoClient {
    private readonly fetchFn: typeof fetch;
    private readonly now: () => number;
    private readonly log: (message: string) => void;
    private readonly timeoutMs: number;
    private refreshing: Promise<TokenSet> | null = null;

    constructor(
        private readonly volvo: VolvoConfig,
        private readonly store: TokenStore,
        options: VolvoClientOptions = {},
    ) {
        this.fetchFn = options.fetchFn ?? fetch;
        this.now = options.now ?? Date.now;
        this.log = options.log ?? console.log;
        this.timeoutMs = options.timeoutMs ?? REQUEST_TIMEOUT_MS;
    }

    async listVehicles(): Promise<string[]> {
        const body = await this.request('/connected-vehicle/v2/vehicles');
        const items = isRecord(body) && Array.isArray(body.data) ? body.data : [];
        return items.flatMap((item: unknown) => (isRecord(item) && typeof item.vin === 'string' ? [item.vin] : []));
    }

    async getEnergyState(vin: string): Promise<unknown> {
        return this.request(`/energy/v2/vehicles/${encodeURIComponent(vin)}/state`, '/energy/v2/vehicles/{vin}/state');
    }

    async resolveVin(): Promise<string> {
        if (this.volvo.vin) {
            return this.volvo.vin;
        }
        const vins = await this.listVehicles();
        if (vins.length === 0) {
            throw new Error('No vehicles on this Volvo account');
        }
        if (vins.length > 1) {
            throw new Error(`Account has ${vins.length} vehicles; set VOLVO_VIN to choose one`);
        }
        return vins[0];
    }

    // `label` is what errors show instead of `path`, so VINs stay out of logs.
    private async request(path: string, label: string = path): Promise<unknown> {
        let response = await this.send(path, label, await this.accessToken());
        if (response.status === 401) {
            await response.body?.cancel();
            response = await this.send(path, label, await this.accessToken(true));
        }
        if (!response.ok) {
            await response.body?.cancel();
            throw new VolvoApiError(`Volvo API returned HTTP ${response.status} for GET ${label}`, response.status);
        }
        return response.json();
    }

    private async send(path: string, label: string, accessToken: string): Promise<Response> {
        try {
            return await this.fetchFn(`${API_BASE_URL}${path}`, {
                headers: {
                    authorization: `Bearer ${accessToken}`,
                    'vcc-api-key': this.volvo.vccApiKey,
                    accept: 'application/json',
                },
                signal: AbortSignal.timeout(this.timeoutMs),
            });
        } catch (error) {
            if (isTimeout(error)) {
                throw new VolvoApiError(`Volvo API timed out for GET ${label}`, 504);
            }
            throw error;
        }
    }

    private async accessToken(force = false): Promise<string> {
        const tokens = await this.store.load();
        if (!tokens) {
            throw new VolvoLoginNeededError();
        }
        if (!force && tokens.expiresAt - this.now() >= REFRESH_MARGIN_MS) {
            return tokens.accessToken;
        }
        return (await this.refresh(tokens)).accessToken;
    }

    // Share one in-flight refresh: a second refresh with an already-rotated token would fail with invalid_grant.
    private refresh(current: TokenSet): Promise<TokenSet> {
        if (!this.refreshing) {
            this.refreshing = this.doRefresh(current).finally(() => {
                this.refreshing = null;
            });
        }
        return this.refreshing;
    }

    private async doRefresh(current: TokenSet): Promise<TokenSet> {
        let next: TokenSet;
        try {
            next = await refreshTokens(this.volvo, current.refreshToken, this.fetchFn, this.now, this.timeoutMs);
        } catch (error) {
            if (isTimeout(error)) {
                // The shared refresh promise is cleared in refresh()'s finally, so the next call tries again.
                throw new VolvoApiError('Volvo token refresh timed out', 504);
            }
            if (error instanceof VolvoAuthError && error.code === 'invalid_grant') {
                this.log(`Volvo login needed: Volvo refused the refresh token (${error.message}). Run node dist/login.js`);
                throw new VolvoLoginNeededError();
            }
            throw error;
        }
        // Save before use: if Volvo rotated the refresh token, the old one is already dead.
        await this.store.save(next);
        this.log(
            `Volvo tokens refreshed: access valid ${Math.round((next.expiresAt - next.obtainedAt) / 1000)}s, ${describeRefreshWindow(next)}`,
        );
        return next;
    }
}
