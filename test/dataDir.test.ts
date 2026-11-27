import { chmod, mkdtemp, readdir, rm, stat } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { ensureDataDir } from '../src/dataDir';

describe('ensureDataDir', () => {
    let tmp: string;

    beforeEach(async () => {
        tmp = await mkdtemp(join(tmpdir(), 'bifrost-data-'));
    });

    afterEach(async () => {
        await chmod(tmp, 0o700);
        await rm(tmp, { recursive: true, force: true });
    });

    it('creates a missing nested directory and leaves it empty', async () => {
        const dir = join(tmp, 'a', 'b');
        await ensureDataDir(dir);
        expect((await stat(dir)).isDirectory()).toBe(true);
        expect(await readdir(dir)).toEqual([]);
    });

    it.skipIf(process.getuid?.() === 0)('rejects a read-only directory', async () => {
        await chmod(tmp, 0o500);
        await expect(ensureDataDir(tmp)).rejects.toThrow(/^DATA_DIR .+ is not writable: /);
    });
});
