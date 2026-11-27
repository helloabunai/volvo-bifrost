/*

Volvo token file: ${DATA_DIR}/volvo-tokens.json

Writes go to a temp file (mode 0600) that is then renamed over the real one, so
a crash mid-write never leaves a half-written file. Both the service and the
login command use this file; load() re-reads it whenever it has been replaced
(new inode or mtime), so a fresh login is picked up without a restart.

*/

import { chmod, readFile, rename, stat, writeFile } from 'fs/promises';
import { join } from 'path';

import { TokenSet } from './auth';

export const TOKEN_FILE = 'volvo-tokens.json';

interface CachedTokens {
    tokens: TokenSet;
    ino: number;
    mtimeMs: number;
}

function parseTokenSet(text: string): TokenSet {
    const value: unknown = JSON.parse(text);
    if (
        typeof value !== 'object' ||
        value === null ||
        typeof (value as TokenSet).accessToken !== 'string' ||
        typeof (value as TokenSet).refreshToken !== 'string' ||
        typeof (value as TokenSet).expiresAt !== 'number'
    ) {
        throw new Error('missing token fields');
    }
    return value as TokenSet;
}

export class TokenStore {
    readonly path: string;
    private cached: CachedTokens | null = null;

    constructor(dataDir: string) {
        this.path = join(dataDir, TOKEN_FILE);
    }

    async load(): Promise<TokenSet | null> {
        let info;
        try {
            info = await stat(this.path);
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
                this.cached = null;
                return null;
            }
            throw error;
        }

        if (this.cached && this.cached.ino === info.ino && this.cached.mtimeMs === info.mtimeMs) {
            return this.cached.tokens;
        }

        let tokens: TokenSet;
        try {
            tokens = parseTokenSet(await readFile(this.path, 'utf8'));
        } catch (error) {
            throw new Error(`Token file ${this.path} is unreadable: ${error instanceof Error ? error.message : String(error)}`);
        }
        this.cached = { tokens, ino: info.ino, mtimeMs: info.mtimeMs };
        return tokens;
    }

    async save(tokens: TokenSet): Promise<void> {
        // Per-process temp name, so the service and the login command never write the same temp file.
        const temp = `${this.path}.${process.pid}.tmp`;
        await writeFile(temp, `${JSON.stringify(tokens, null, 2)}\n`, { mode: 0o600 });
        await chmod(temp, 0o600);
        await rename(temp, this.path);
        const info = await stat(this.path);
        this.cached = { tokens, ino: info.ino, mtimeMs: info.mtimeMs };
    }
}
