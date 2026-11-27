/*

Local dev convenience: load .env.local if it exists. In Docker, config comes
from --env-file / env_file instead and there is no .env.local in the image.

*/

import { existsSync } from 'fs';

export function loadLocalEnv(): void {
    if (existsSync('.env.local')) {
        process.loadEnvFile('.env.local');
    }
}
