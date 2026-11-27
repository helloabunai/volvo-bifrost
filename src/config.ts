/*

Configuration loading for volvo-bifrost.

All behaviour is driven by environment variables (see .env.example).
Values are parsed and validated once at startup so the rest of the app
can rely on a fully-formed AppConfig.

*/

// Settings from the published app at developer.volvocars.com.
export interface VolvoConfig {
    clientId: string;
    clientSecret: string;
    vccApiKey: string;
    // Which car. Unset means "the only car on the account".
    vin?: string;
    // Must match a redirect URI registered on the Volvo app.
    redirectUri: string;
}

export interface AppConfig {
    // Bearer token every non-public route requires.
    apiToken: string;
    // Port the HTTP API listens on.
    port: number;
    // Directory for persistent state (Volvo OAuth tokens).
    dataDir: string;
    volvo: VolvoConfig;
}

export const DEFAULT_REDIRECT_URI = 'https://helloabunai.github.io/volvo-bifrost/callback';

const MIN_TOKEN_LENGTH = 16;
const DEFAULT_PORT = 8090;
const DEFAULT_DATA_DIR = '/data';
// Client IDs from the legacy Volvo ID system, which Volvo switches off on 2027-01-31.
const LEGACY_CLIENT_ID_PREFIX = 'dc-';

// Blank values count as unset, so `PORT=` in an env file falls back to the default.
function readEnv(env: NodeJS.ProcessEnv, name: string): string | undefined {
    const value = env[name]?.trim();
    return value === undefined || value === '' ? undefined : value;
}

function requireEnv(env: NodeJS.ProcessEnv, name: string): string {
    const value = readEnv(env, name);
    if (value === undefined) {
        throw new Error(`Missing required environment variable: ${name}`);
    }
    return value;
}

function parsePort(raw: string | undefined): number {
    if (raw === undefined) {
        return DEFAULT_PORT;
    }
    const port = Number(raw);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
        throw new Error(`PORT must be an integer 1-65535, got: ${raw}`);
    }
    return port;
}

function parseVolvo(env: NodeJS.ProcessEnv): VolvoConfig {
    const clientId = requireEnv(env, 'VOLVO_CLIENT_ID');
    if (clientId.startsWith(LEGACY_CLIENT_ID_PREFIX)) {
        throw new Error(
            `VOLVO_CLIENT_ID starts with "${LEGACY_CLIENT_ID_PREFIX}": that is a legacy Volvo ID app, which stops working on 2027-01-31. ` +
                'Create a new app at developer.volvocars.com.',
        );
    }
    return {
        clientId,
        clientSecret: requireEnv(env, 'VOLVO_CLIENT_SECRET'),
        vccApiKey: requireEnv(env, 'VOLVO_VCC_API_KEY'),
        vin: readEnv(env, 'VOLVO_VIN'),
        redirectUri: readEnv(env, 'VOLVO_REDIRECT_URI') ?? DEFAULT_REDIRECT_URI,
    };
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
    const apiToken = requireEnv(env, 'API_TOKEN');
    if (apiToken.length < MIN_TOKEN_LENGTH) {
        throw new Error(`API_TOKEN must be at least ${MIN_TOKEN_LENGTH} characters`);
    }

    return {
        apiToken,
        port: parsePort(readEnv(env, 'PORT')),
        dataDir: readEnv(env, 'DATA_DIR') ?? DEFAULT_DATA_DIR,
        volvo: parseVolvo(env),
    };
}
