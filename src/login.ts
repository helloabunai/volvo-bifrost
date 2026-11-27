/*

Volvo login for volvo-bifrost.

  docker exec -it volvo-bifrost node dist/login.js     (on the NAS)
  npm run login                                        (locally)

Prints a Volvo login link. After logging in, the browser lands on the callback
page (https://helloabunai.github.io/volvo-bifrost/callback), which shows a
one-time code. Paste it here (or the whole callback URL). The tokens are saved
to DATA_DIR, where the running service picks them up without a restart.

Then it prints what Volvo granted, how long the login lasts, and checks the
connection by listing the cars and reading the battery level.

  --all-scopes   also ask for lock, unlock, engine start/stop and honk/flash

*/

import { createInterface } from 'readline/promises';

import { loadConfig } from './config';
import { ensureDataDir } from './dataDir';
import { loadLocalEnv } from './localEnv';
import { createLoginRequest, exchangeCode, parseCodeInput } from './volvo/auth';
import { VolvoClient } from './volvo/client';
import { describeBattery, describeLifetime, maskVin, missingScopes } from './volvo/format';
import { DEFAULT_SCOPES, RESTRICTED_SCOPES } from './volvo/scopes';
import { TokenStore } from './volvo/tokenStore';

function message(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}

async function ask(prompt: string): Promise<string> {
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    try {
        return await new Promise<string>((resolve, reject) => {
            // Input ended (Ctrl-D, or nothing piped in) before a line arrived.
            rl.once('close', () => reject(new Error('No code pasted')));
            rl.question(prompt).then(resolve, reject);
        });
    } finally {
        rl.close();
    }
}

async function login(): Promise<{ client: VolvoClient }> {
    loadLocalEnv();
    const config = loadConfig();
    await ensureDataDir(config.dataDir);

    const scopes = process.argv.includes('--all-scopes') ? [...DEFAULT_SCOPES, ...RESTRICTED_SCOPES] : DEFAULT_SCOPES;
    const request = createLoginRequest(config.volvo, scopes);
    console.log('Open this link and log in to Volvo:\n');
    console.log(`${request.url}\n`);

    const input = await ask('Paste the code from the callback page (or the whole callback URL): ');
    const code = parseCodeInput(input, request.state);
    const tokens = await exchangeCode(config.volvo, code, request.codeVerifier);
    const store = new TokenStore(config.dataDir);
    await store.save(tokens);

    console.log(`\nLogged in. Tokens saved to ${store.path}\n`);
    console.log('Granted scopes:');
    for (const scope of tokens.scope.split(' ').filter(Boolean).sort()) {
        console.log(`  ${scope}`);
    }
    const missing = missingScopes(scopes, tokens.scope);
    if (missing.length > 0) {
        console.log('Requested but not granted:');
        for (const scope of missing) {
            console.log(`  ${scope}`);
        }
    }
    console.log(`\nAccess token lasts:  ${describeLifetime((tokens.expiresAt - tokens.obtainedAt) / 1000)}`);
    console.log(
        `Refresh token lasts: ${describeLifetime(
            tokens.refreshExpiresAt === null ? null : (tokens.refreshExpiresAt - tokens.obtainedAt) / 1000,
        )}`,
    );

    return { client: new VolvoClient(config.volvo, store) };
}

async function checkConnection(client: VolvoClient): Promise<void> {
    console.log('\nChecking the connection...');
    const vins = await client.listVehicles();
    console.log(`Vehicles on this account: ${vins.length}${vins.length > 0 ? ` (${vins.map(maskVin).join(', ')})` : ''}`);
    const vin = await client.resolveVin();
    console.log(`Battery (${maskVin(vin)}): ${describeBattery(await client.getEnergyState(vin))}`);
}

async function main(): Promise<void> {
    let client: VolvoClient;
    try {
        ({ client } = await login());
    } catch (error) {
        console.error(`Login failed: ${message(error)}`);
        process.exit(1);
    }
    try {
        await checkConnection(client);
    } catch (error) {
        // The login itself worked and is saved; only the check failed.
        console.error(`Connection check failed: ${message(error)}`);
        process.exit(1);
    }
    process.exit(0);
}

void main();
