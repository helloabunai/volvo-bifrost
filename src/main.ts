/*

volvo-bifrost

Wraps Volvo's developer APIs behind one small REST API, for Siri Shortcuts
(actions) and Homebridge (Home app tiles).

See README.md for the why, and .env.example for configuration.

*/

import { existsSync } from 'fs';

import { AppConfig, loadConfig } from './config';
import { ensureDataDir } from './dataDir';
import { buildServer } from './server';

// Local dev convenience: in Docker, config comes from --env-file / env_file instead.
if (existsSync('.env.local')) {
    process.loadEnvFile('.env.local');
}

async function main(): Promise<void> {
    let config: AppConfig;
    try {
        config = loadConfig();
        await ensureDataDir(config.dataDir);
    } catch (error) {
        console.error(`Configuration error: ${error instanceof Error ? error.message : String(error)}`);
        process.exit(1);
    }

    const app = buildServer(config, { logger: true });

    // Docker stop sends SIGTERM to PID 1 (us); close cleanly instead of waiting to be SIGKILLed.
    let shuttingDown = false;
    const shutdown = async (signal: string): Promise<void> => {
        if (shuttingDown) {
            return;
        }
        shuttingDown = true;
        app.log.info(`Received ${signal}, shutting down`);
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
}

void main();
