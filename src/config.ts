/*

Configuration loading for volvo-bifrost.

All behaviour is driven by environment variables (see .env.example).
Values are parsed and validated once at startup so the rest of the app
can rely on a fully-formed AppConfig.

*/

export interface AppConfig {
    // Bearer token every non-public route requires.
    apiToken: string;
    // Port the HTTP API listens on.
    port: number;
    // Directory for persistent state (e.g. Volvo OAuth tokens later on).
    dataDir: string;
}

const MIN_TOKEN_LENGTH = 16;
const DEFAULT_PORT = 8090;
const DEFAULT_DATA_DIR = '/data';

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

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
    const apiToken = requireEnv(env, 'API_TOKEN');
    if (apiToken.length < MIN_TOKEN_LENGTH) {
        throw new Error(`API_TOKEN must be at least ${MIN_TOKEN_LENGTH} characters`);
    }

    return {
        apiToken,
        port: parsePort(readEnv(env, 'PORT')),
        dataDir: readEnv(env, 'DATA_DIR') ?? DEFAULT_DATA_DIR,
    };
}
