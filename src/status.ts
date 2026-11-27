/*

Cached car status for Home tiles (served at GET /v1/status).

The poller asks Volvo every few minutes for three things (energy state, doors,
windows) and keeps the latest answer for each in memory. Each source is a
separate section with its own timestamp: if one read fails, that section keeps
its previous values and the others still update. A section older than three
poll intervals is marked stale, so nobody mistakes old data for current.

Homebridge reads this cache as often as it likes; only the poller talks to Volvo.

*/

import { VolvoClient } from './volvo/client';

// Doors tile: the four doors, the bonnet and the tailgate (not the fuel lid or the central lock).
export const DOOR_FIELDS: readonly string[] = ['frontLeftDoor', 'frontRightDoor', 'rearLeftDoor', 'rearRightDoor', 'hood', 'tailgate'];
// Windows tile: the four windows and the sunroof (if the car has one; otherwise Volvo says UNSPECIFIED).
export const WINDOW_FIELDS: readonly string[] = ['frontLeftWindow', 'frontRightWindow', 'rearLeftWindow', 'rearRightWindow', 'sunroof'];

interface EnergyValues {
    batteryLevel: number | null;
    charging: boolean | null;
    pluggedIn: boolean | null;
}

export interface EnergySection extends EnergyValues {
    updatedAt: string;
    stale: boolean;
}

export interface OpenSection {
    open: boolean | null;
    updatedAt: string;
    stale: boolean;
}

export interface StatusReport {
    energy: EnergySection | null;
    doors: OpenSection | null;
    windows: OpenSection | null;
    // What went wrong in the latest poll, if anything ("doors: ...; windows: ...").
    error?: string;
}

export type StatusSource = Pick<VolvoClient, 'resolveVin' | 'getEnergyState' | 'getDoors' | 'getWindows'>;
export type StatusReader = Pick<StatusPoller, 'report'>;

interface Stored<T> {
    values: T;
    at: number;
}

const STALE_AFTER_INTERVALS = 3;

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null;
}

function message(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}

// An Energy API field's value, only when Volvo reports it as OK.
function okValue(state: unknown, name: string): unknown {
    const field = isRecord(state) ? state[name] : undefined;
    return isRecord(field) && field.status === 'OK' ? field.value : undefined;
}

export function readEnergy(state: unknown): EnergyValues {
    const level = okValue(state, 'batteryChargeLevel');
    const chargingStatus = okValue(state, 'chargingStatus');
    const connection = okValue(state, 'chargerConnectionStatus');

    let pluggedIn: boolean | null = null;
    if (connection === 'CONNECTED') {
        pluggedIn = true;
    } else if (connection === 'DISCONNECTED') {
        pluggedIn = false;
    }
    return {
        batteryLevel: typeof level === 'number' ? level : null,
        charging: typeof chargingStatus === 'string' ? chargingStatus === 'CHARGING' : null,
        pluggedIn,
    };
}

// true if any field is OPEN/AJAR, false if the known ones are all CLOSED, null if nothing is known.
export function anyOpen(body: unknown, fields: readonly string[]): boolean | null {
    const data = isRecord(body) && isRecord(body.data) ? body.data : null;
    if (!data) {
        return null;
    }
    let known = false;
    for (const name of fields) {
        const field = data[name];
        const value = isRecord(field) ? field.value : undefined;
        if (value === 'OPEN' || value === 'AJAR') {
            return true;
        }
        if (value === 'CLOSED') {
            known = true;
        }
    }
    return known ? false : null;
}

export class StatusPoller {
    private readonly intervalMs: number;
    private readonly now: () => number;
    private readonly log: (message: string) => void;
    private energy: Stored<EnergyValues> | null = null;
    private doors: Stored<boolean | null> | null = null;
    private windows: Stored<boolean | null> | null = null;
    private lastError: string | undefined;
    private running: Promise<void> | null = null;
    private timer: NodeJS.Timeout | undefined;

    constructor(
        private readonly source: StatusSource,
        options: { intervalMs: number; now?: () => number; log?: (message: string) => void },
    ) {
        this.intervalMs = options.intervalMs;
        this.now = options.now ?? Date.now;
        this.log = options.log ?? console.log;
    }

    // One round of Volvo reads. Never rejects; a call while a round is running joins that round.
    poll(): Promise<void> {
        if (!this.running) {
            this.running = this.round().finally(() => {
                this.running = null;
            });
        }
        return this.running;
    }

    start(): void {
        void this.poll();
        this.timer = setInterval(() => void this.poll(), this.intervalMs);
        this.timer.unref();
    }

    stop(): void {
        clearInterval(this.timer);
        this.timer = undefined;
    }

    report(): StatusReport | null {
        if (!this.energy && !this.doors && !this.windows) {
            return null;
        }
        const report: StatusReport = {
            energy: this.energy ? { ...this.energy.values, ...this.when(this.energy.at) } : null,
            doors: this.doors ? { open: this.doors.values, ...this.when(this.doors.at) } : null,
            windows: this.windows ? { open: this.windows.values, ...this.when(this.windows.at) } : null,
        };
        if (this.lastError) {
            report.error = this.lastError;
        }
        return report;
    }

    private when(at: number): { updatedAt: string; stale: boolean } {
        return {
            updatedAt: new Date(at).toISOString(),
            stale: this.now() - at > STALE_AFTER_INTERVALS * this.intervalMs,
        };
    }

    private async round(): Promise<void> {
        let vin: string;
        try {
            vin = await this.source.resolveVin();
        } catch (error) {
            this.finish([`vehicle: ${message(error)}`]);
            return;
        }

        const [energy, doors, windows] = await Promise.allSettled([
            this.source.getEnergyState(vin),
            this.source.getDoors(vin),
            this.source.getWindows(vin),
        ]);
        const at = this.now();
        const errors: string[] = [];

        if (energy.status === 'fulfilled') {
            this.energy = { values: readEnergy(energy.value), at };
        } else {
            errors.push(`energy: ${message(energy.reason)}`);
        }
        if (doors.status === 'fulfilled') {
            this.doors = { values: anyOpen(doors.value, DOOR_FIELDS), at };
        } else {
            errors.push(`doors: ${message(doors.reason)}`);
        }
        if (windows.status === 'fulfilled') {
            this.windows = { values: anyOpen(windows.value, WINDOW_FIELDS), at };
        } else {
            errors.push(`windows: ${message(windows.reason)}`);
        }
        this.finish(errors);
    }

    private finish(errors: string[]): void {
        this.lastError = errors.length > 0 ? errors.join('; ') : undefined;
        if (this.lastError) {
            this.log(`Volvo status poll failed: ${this.lastError}`);
        }
    }
}
