import { beforeEach, describe, expect, it } from 'vitest';

import { DOOR_FIELDS, StatusPoller, StatusSource, WINDOW_FIELDS, anyOpen, readEnergy } from '../src/status';
import { VolvoApiError, VolvoLoginNeededError } from '../src/volvo/client';
import { REAL_DOORS, REAL_ENERGY_STATE, REAL_WINDOWS, withField } from './fixtures/realCar';

const INTERVAL = 600_000;
const T0 = 1_700_000_000_000;

describe('readEnergy', () => {
    it('reads the real car state', () => {
        expect(readEnergy(REAL_ENERGY_STATE)).toEqual({ batteryLevel: 100, charging: false, pluggedIn: true });
    });

    it('reads charging and unplugged', () => {
        const state = {
            ...REAL_ENERGY_STATE,
            chargingStatus: { status: 'OK', value: 'CHARGING' },
            chargerConnectionStatus: { status: 'OK', value: 'DISCONNECTED' },
        };
        expect(readEnergy(state)).toMatchObject({ charging: true, pluggedIn: false });
    });

    it('gives null for missing or failed fields', () => {
        expect(readEnergy({ batteryChargeLevel: { status: 'ERROR' } })).toEqual({
            batteryLevel: null,
            charging: null,
            pluggedIn: null,
        });
        for (const junk of [{}, null, 'x']) {
            expect(readEnergy(junk)).toEqual({ batteryLevel: null, charging: null, pluggedIn: null });
        }
    });
});

describe('anyOpen', () => {
    it('is false when the real car is shut', () => {
        expect(anyOpen(REAL_DOORS, DOOR_FIELDS)).toBe(false);
        expect(anyOpen(REAL_WINDOWS, WINDOW_FIELDS)).toBe(false);
    });

    it('is true when anything in the group is open or ajar', () => {
        expect(anyOpen(withField(REAL_DOORS, 'tailgate', 'OPEN'), DOOR_FIELDS)).toBe(true);
        expect(anyOpen(withField(REAL_DOORS, 'hood', 'AJAR'), DOOR_FIELDS)).toBe(true);
        expect(anyOpen(withField(REAL_WINDOWS, 'rearLeftWindow', 'OPEN'), WINDOW_FIELDS)).toBe(true);
    });

    it('ignores the fuel lid and central lock', () => {
        expect(anyOpen(withField(REAL_DOORS, 'tankLid', 'OPEN'), DOOR_FIELDS)).toBe(false);
        expect(anyOpen(withField(REAL_DOORS, 'centralLock', 'OPEN'), DOOR_FIELDS)).toBe(false);
    });

    it('is null when nothing is known', () => {
        const unknown = { data: Object.fromEntries(DOOR_FIELDS.map((field) => [field, { value: 'UNSPECIFIED' }])) };
        expect(anyOpen(unknown, DOOR_FIELDS)).toBeNull();
        expect(anyOpen({}, DOOR_FIELDS)).toBeNull();
        expect(anyOpen(null, DOOR_FIELDS)).toBeNull();
    });
});

describe('StatusPoller', () => {
    let clock: number;
    let logs: string[];
    let calls: { vin: number; energy: number; doors: number; windows: number };
    let energy: () => Promise<unknown>;
    let doors: () => Promise<unknown>;
    let windows: () => Promise<unknown>;
    let vin: () => Promise<string>;
    let poller: StatusPoller;

    beforeEach(() => {
        clock = T0;
        logs = [];
        calls = { vin: 0, energy: 0, doors: 0, windows: 0 };
        energy = async () => REAL_ENERGY_STATE;
        doors = async () => REAL_DOORS;
        windows = async () => REAL_WINDOWS;
        vin = async () => 'VIN1';
        const source: StatusSource = {
            resolveVin: async () => {
                calls.vin += 1;
                return vin();
            },
            getEnergyState: async () => {
                calls.energy += 1;
                return energy();
            },
            getDoors: async () => {
                calls.doors += 1;
                return doors();
            },
            getWindows: async () => {
                calls.windows += 1;
                return windows();
            },
        };
        poller = new StatusPoller(source, { intervalMs: INTERVAL, now: () => clock, log: (message) => logs.push(message) });
    });

    it('has no report before the first poll', () => {
        expect(poller.report()).toBeNull();
    });

    it('reports all three sections after a good poll', async () => {
        await poller.poll();
        expect(calls).toEqual({ vin: 1, energy: 1, doors: 1, windows: 1 });
        const updatedAt = new Date(T0).toISOString();
        expect(poller.report()).toEqual({
            energy: { batteryLevel: 100, charging: false, pluggedIn: true, updatedAt, stale: false },
            doors: { open: false, updatedAt, stale: false },
            windows: { open: false, updatedAt, stale: false },
        });
    });

    it('keeps a failed section and updates the others', async () => {
        await poller.poll();
        clock = T0 + INTERVAL;
        doors = async () => {
            throw new VolvoApiError('Volvo API returned HTTP 500 for GET /connected-vehicle/v2/vehicles/{vin}/doors', 500);
        };
        windows = async () => withField(REAL_WINDOWS, 'sunroof', 'OPEN');
        await poller.poll();

        const report = poller.report();
        expect(report?.doors).toEqual({ open: false, updatedAt: new Date(T0).toISOString(), stale: false });
        expect(report?.windows).toEqual({ open: true, updatedAt: new Date(T0 + INTERVAL).toISOString(), stale: false });
        expect(report?.energy?.updatedAt).toBe(new Date(T0 + INTERVAL).toISOString());
        expect(report?.error).toBe('doors: Volvo API returned HTTP 500 for GET /connected-vehicle/v2/vehicles/{vin}/doors');
        expect(logs.some((line) => line.includes('doors: Volvo API returned HTTP 500'))).toBe(true);
    });

    it('marks a section stale after three missed intervals', async () => {
        await poller.poll();
        clock = T0 + 3 * INTERVAL + 1;
        expect(poller.report()?.energy?.stale).toBe(true);
        expect(poller.report()?.doors?.stale).toBe(true);
    });

    it('reports a needed login and keeps what it had', async () => {
        await poller.poll();
        const needLogin = async () => {
            throw new VolvoLoginNeededError();
        };
        energy = needLogin;
        doors = needLogin;
        windows = needLogin;
        await poller.poll();

        const report = poller.report();
        expect(report?.error).toContain('Volvo login needed');
        expect(report?.energy?.batteryLevel).toBe(100);
    });

    it('does not start a second round while one is running', async () => {
        let release: () => void = () => undefined;
        energy = () =>
            new Promise((resolve) => {
                release = () => resolve(REAL_ENERGY_STATE);
            });
        const first = poller.poll();
        const second = poller.poll();
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(calls.energy).toBe(1);
        release();
        await Promise.all([first, second]);
        expect(calls).toEqual({ vin: 1, energy: 1, doors: 1, windows: 1 });
    });

    it('reports a failed vehicle lookup without touching the sections', async () => {
        await poller.poll();
        const before = poller.report();
        vin = async () => {
            throw new Error('No vehicles on this Volvo account');
        };
        await poller.poll();
        const after = poller.report();
        expect(after?.energy).toEqual(before?.energy);
        expect(after?.error).toBe('vehicle: No vehicles on this Volvo account');
    });
});
