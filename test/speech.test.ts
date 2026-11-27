import { describe, expect, it } from 'vitest';

import { climateReply, errorReply, summarize } from '../src/speech';
import { VolvoApiError, VolvoLoginNeededError } from '../src/volvo/client';

const NO_RESPONSE = "The car didn't respond. It may be asleep or out of signal.";
const LOGIN = 'I need a fresh Volvo login before I can do that.';

describe('climateReply', () => {
    it.each([
        ['start', 'COMPLETED', 200, "Starting the car's climate."],
        ['stop', 'COMPLETED', 200, "Stopping the car's climate."],
        ['start', 'DELIVERED', 200, "Sent to the car. It hasn't confirmed yet."],
        ['start', 'CONNECTION_FAILURE', 502, NO_RESPONSE],
        ['start', 'DELIVERY_TIMEOUT', 502, NO_RESPONSE],
        ['stop', 'CAR_IN_SLEEP_MODE', 502, NO_RESPONSE],
        ['start', 'UNKNOWN', 502, "Volvo couldn't confirm whether the car got that."],
        ['start', 'REJECTED', 502, "Couldn't start the climate: rejected."],
        ['stop', 'NOT_ALLOWED_NOW', 502, "Couldn't stop the climate: not allowed now."],
    ] as const)('%s + %s -> %i', (action, status, httpStatus, text) => {
        expect(climateReply(action, status)).toEqual({ httpStatus, text });
    });
});

describe('errorReply', () => {
    it('asks for a login', () => {
        expect(errorReply(new VolvoLoginNeededError(), 'command')).toEqual({ httpStatus: 503, text: LOGIN });
        expect(errorReply(new VolvoLoginNeededError(), 'read')).toEqual({ httpStatus: 503, text: LOGIN });
    });

    it('reports Volvo API failures', () => {
        expect(errorReply(new VolvoApiError('x', 500), 'read')).toEqual({ httpStatus: 502, text: "Volvo isn't answering right now." });
        expect(errorReply(new VolvoApiError('x', 504), 'read')).toEqual({ httpStatus: 504, text: "Volvo isn't answering right now." });
    });

    it('does not claim a timed-out command failed', () => {
        expect(errorReply(new VolvoApiError('x', 504), 'command')).toEqual({
            httpStatus: 504,
            text: 'Volvo is taking too long to answer. The car may still do it.',
        });
    });

    it('falls back for anything else', () => {
        expect(errorReply(new Error('boom'), 'read')).toEqual({
            httpStatus: 500,
            text: 'Something went wrong. Check the volvo-bifrost logs.',
        });
    });
});

describe('summarize', () => {
    // Captured from the real car on 2026-11-27.
    const realState = {
        batteryChargeLevel: { status: 'OK', value: 100, unit: 'percentage', updatedAt: '2026-11-27T01:27:02Z' },
        electricRange: { status: 'OK', value: 37, unit: 'km', updatedAt: '2026-11-27T01:27:02Z' },
        chargerConnectionStatus: { status: 'OK', value: 'CONNECTED', updatedAt: '2026-11-27T01:27:02Z' },
        chargingStatus: { status: 'OK', value: 'DONE', updatedAt: '2026-11-27T01:27:02Z' },
        chargingType: { status: 'OK', value: 'AC', updatedAt: '2026-11-27T01:27:02Z' },
        chargerPowerStatus: { status: 'OK', value: 'PROVIDING_POWER', updatedAt: '2026-11-27T01:27:02Z' },
        estimatedChargingTimeToTargetBatteryChargeLevel: { status: 'OK', value: 0, unit: 'minutes', updatedAt: '2026-11-27T01:27:02Z' },
        chargingCurrentLimit: { status: 'ERROR', code: 'PROPERTY_NOT_SUPPORTED', message: 'Property is not supported for this vehicle' },
        targetBatteryChargeLevel: { status: 'OK', value: 100, unit: 'percentage', updatedAt: '2026-11-27T09:06:37Z' },
        chargingPower: { status: 'ERROR', code: 'PROPERTY_NOT_FOUND', message: 'No valid value could be found for the requested resource' },
        transferLimit: { status: 'ERROR', code: 'PROPERTY_NOT_SUPPORTED', message: 'Property is not supported for this vehicle' },
    };

    it('summarizes the real car state', () => {
        expect(summarize(realState)).toBe('Battery 100%, 37 km electric range, plugged in, charging done.');
    });

    it('says how long charging has to go', () => {
        const charging = {
            ...realState,
            chargingStatus: { status: 'OK', value: 'CHARGING' },
            estimatedChargingTimeToTargetBatteryChargeLevel: { status: 'OK', value: 45, unit: 'minutes' },
        };
        expect(summarize(charging)).toContain('charging, about 45 min to go');
    });

    it('says when the car is not plugged in', () => {
        const unplugged = { ...realState, chargerConnectionStatus: { status: 'OK', value: 'DISCONNECTED' } };
        expect(summarize(unplugged)).toContain('not plugged in');
    });

    it('leaves out fields that are not OK', () => {
        const noBattery = { ...realState, batteryChargeLevel: { status: 'ERROR' } };
        expect(summarize(noBattery)).toBe('37 km electric range, plugged in, charging done.');
    });

    it.each([[{}], [null], ['garbage']])('copes with %j', (state) => {
        expect(summarize(state)).toBe("The car didn't report its battery right now.");
    });
});
