import { describe, expect, it } from 'vitest';

import { StatusReport, tileValues } from '../src/tiles.js';

const at = '2026-11-27T11:13:49.619Z';

function report(overrides: Partial<StatusReport> = {}): StatusReport {
    return {
        energy: { batteryLevel: 78, charging: false, pluggedIn: true, updatedAt: at, stale: false },
        doors: { open: false, updatedAt: at, stale: false },
        windows: { open: true, updatedAt: at, stale: false },
        ...overrides,
    };
}

describe('tileValues', () => {
    it('gives nothing without a report', () => {
        expect(tileValues(null)).toEqual({ battery: null, charger: null, doors: null, windows: null });
    });

    it('maps a fresh report', () => {
        expect(tileValues(report())).toEqual({
            battery: { level: 78, charging: false, low: false },
            charger: true,
            doors: false,
            windows: true,
        });
    });

    it('warns below 20%', () => {
        const energy = (level: number) => ({ batteryLevel: level, charging: false, pluggedIn: true, updatedAt: at, stale: false });
        expect(tileValues(report({ energy: energy(19) })).battery?.low).toBe(true);
        expect(tileValues(report({ energy: energy(20) })).battery?.low).toBe(false);
    });

    it('drops stale sections only', () => {
        const values = tileValues(report({ energy: { batteryLevel: 78, charging: false, pluggedIn: true, updatedAt: at, stale: true } }));
        expect(values.battery).toBeNull();
        expect(values.charger).toBeNull();
        expect(values.doors).toBe(false);
        expect(values.windows).toBe(true);
    });

    it('handles unknown values', () => {
        const energy = { batteryLevel: null, charging: null, pluggedIn: null, updatedAt: at, stale: false };
        expect(tileValues(report({ energy })).battery).toBeNull();
        expect(tileValues(report({ energy })).charger).toBeNull();
        expect(
            tileValues(report({ energy: { ...energy, batteryLevel: 50 } })).battery,
        ).toEqual({ level: 50, charging: false, low: false });
        expect(tileValues(report({ doors: { open: null, updatedAt: at, stale: false } })).doors).toBeNull();
        expect(tileValues(report({ windows: null })).windows).toBeNull();
    });
});
