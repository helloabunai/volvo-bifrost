/*

Persistent state directory check.

Run once at startup so a volume the container user can't write to (e.g. a
Synology bind mount owned by root) fails loudly now, not later when we first
try to save Volvo OAuth tokens.

*/

import { mkdir, unlink, writeFile } from 'fs/promises';
import { join } from 'path';

const PROBE_FILE = '.write-test';

export async function ensureDataDir(dir: string): Promise<void> {
    try {
        await mkdir(dir, { recursive: true });
        const probe = join(dir, PROBE_FILE);
        await writeFile(probe, '');
        await unlink(probe);
    } catch (error) {
        throw new Error(`DATA_DIR ${dir} is not writable: ${error instanceof Error ? error.message : String(error)}`);
    }
}
