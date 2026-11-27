/*

volvo-bifrost

Wraps Volvo's developer APIs behind one small REST API, for Siri Shortcuts
(actions) and Homebridge (Home app tiles).

See README.md for the why, and .env.example for configuration.

*/

import { AppConfig, loadConfig } from './config';
import { ensureDataDir } from './dataDir';
import { loadLocalEnv } from './localEnv';
import { buildServer } from './server';
import { StatusPoller } from './status';
import { VolvoClient } from './volvo/client';
import { TokenStore } from './volvo/tokenStore';

loadLocalEnv();

async function main(): Promise<void> {
    let config: AppConfig;
    try {
        config = loadConfig();
        await ensureDataDir(config.dataDir);
    } catch (error) {
        console.error(`Configuration error: ${error instanceof Error ? error.message : String(error)}`);
        process.exit(1);
    }

    const store = new TokenStore(config.dataDir);
    // The client logs through the app's logger, which exists only once the app is built.
    let log: (message: string) => void = console.log;
    const volvo = new VolvoClient(config.volvo, store, { log: (message) => log(message) });
    // Only logs failed polls.
    const poller = new StatusPoller(volvo, {
        intervalMs: config.statusPollMinutes * 60_000,
        log: (message) => app.log.warn(message),
    });
    const app = buildServer(config, volvo, poller, { logger: true });
    log = (message) => (message.startsWith('Volvo login needed') ? app.log.warn(message) : app.log.info(message));

    try {
        if ((await store.load()) === null) {
            app.log.warn(
                'No Volvo login yet: run "docker exec -it volvo-bifrost node dist/login.js" (or "npm run login" locally)',
            );
        }
    } catch (error) {
        app.log.error(`${error instanceof Error ? error.message : String(error)}. Run the login command again to replace it.`);
    }

    // Docker stop sends SIGTERM to PID 1 (us); close cleanly instead of waiting to be SIGKILLed.
    let shuttingDown = false;
    const shutdown = async (signal: string): Promise<void> => {
        if (shuttingDown) {
            return;
        }
        shuttingDown = true;
        app.log.info(`Received ${signal}, shutting down`);
        poller.stop();
        await app.close();
        process.exit(0);
    };
    process.on('SIGINT', () => void shutdown('SIGINT'));
    process.on('SIGTERM', () => void shutdown('SIGTERM'));

    try {
        await app.listen({ port: config.port, host: '0.0.0.0' });
    } catch (error) {
        app.log.error(error, `Failed to listen on port ${config.port}`);
        process.exit(1);
    }
    poller.start();
}

void main();
