/*

Spoken replies for Siri Shortcuts.

Every reply is one plain sentence plus an HTTP status that means something,
so a Shortcut can just speak the response, and a Homebridge switch (later)
can go by the status code.

*/

import { VolvoApiError, VolvoLoginNeededError } from './volvo/client';

export interface Reply {
    httpStatus: number;
    text: string;
}

type ClimateAction = 'start' | 'stop';

const CLIMATE_DONE: Record<ClimateAction, string> = {
    start: "Starting the car's climate.",
    stop: "Stopping the car's climate.",
};
const NO_RESPONSE = "The car didn't respond. It may be asleep or out of signal.";
const NO_BATTERY_REPORT = "The car didn't report its battery right now.";

// CONNECTION_FAILURE -> "connection failure"
function inWords(status: string): string {
    return status.toLowerCase().replace(/_/g, ' ');
}

export function climateReply(action: ClimateAction, status: string): Reply {
    if (status === 'COMPLETED') {
        return { httpStatus: 200, text: CLIMATE_DONE[action] };
    }
    if (status === 'DELIVERED') {
        return { httpStatus: 200, text: "Sent to the car. It hasn't confirmed yet." };
    }
    if (status === 'UNKNOWN') {
        return { httpStatus: 502, text: "Volvo couldn't confirm whether the car got that." };
    }
    if (/TIMEOUT|CONNECTION|SLEEP/.test(status)) {
        return { httpStatus: 502, text: NO_RESPONSE };
    }
    return { httpStatus: 502, text: `Couldn't ${action} the climate: ${inWords(status)}.` };
}

export function errorReply(error: unknown, kind: 'command' | 'read'): Reply {
    if (error instanceof VolvoLoginNeededError) {
        return { httpStatus: 503, text: 'I need a fresh Volvo login before I can do that.' };
    }
    if (error instanceof VolvoApiError) {
        if (error.status === 504 && kind === 'command') {
            // We stopped waiting, but the car may still act on it: don't claim it failed.
            return { httpStatus: 504, text: 'Volvo is taking too long to answer. The car may still do it.' };
        }
        return { httpStatus: error.status === 504 ? 504 : 502, text: "Volvo isn't answering right now." };
    }
    return { httpStatus: 500, text: 'Something went wrong. Check the volvo-bifrost logs.' };
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null;
}

// An Energy API field, only when Volvo reports it as OK.
function okField(state: unknown, name: string): Record<string, unknown> | undefined {
    const field = isRecord(state) ? state[name] : undefined;
    return isRecord(field) && field.status === 'OK' ? field : undefined;
}

function okNumber(state: unknown, name: string): number | undefined {
    const value = okField(state, name)?.value;
    return typeof value === 'number' ? value : undefined;
}

function okString(state: unknown, name: string): string | undefined {
    const value = okField(state, name)?.value;
    return typeof value === 'string' ? value : undefined;
}

function chargingWords(state: unknown): string | undefined {
    switch (okString(state, 'chargingStatus')) {
        case 'CHARGING': {
            const minutes = okNumber(state, 'estimatedChargingTimeToTargetBatteryChargeLevel');
            return minutes !== undefined && minutes > 0 ? `charging, about ${minutes} min to go` : 'charging';
        }
        case 'DONE':
            return 'charging done';
        case 'SCHEDULED':
            return 'charging scheduled';
        case 'FAULT':
        case 'ERROR':
            return 'charging fault';
        default:
            return undefined;
    }
}

// "Battery 100%, 37 km electric range, plugged in, charging done."
export function summarize(energyState: unknown): string {
    const parts: string[] = [];

    const battery = okNumber(energyState, 'batteryChargeLevel');
    if (battery !== undefined) {
        parts.push(`Battery ${battery}%`);
    }
    const range = okNumber(energyState, 'electricRange');
    if (range !== undefined) {
        const unit = okField(energyState, 'electricRange')?.unit;
        parts.push(`${range} ${typeof unit === 'string' ? unit : 'km'} electric range`);
    }
    const connection = okString(energyState, 'chargerConnectionStatus');
    if (connection === 'CONNECTED') {
        parts.push('plugged in');
    } else if (connection === 'DISCONNECTED') {
        parts.push('not plugged in');
    }
    const charging = chargingWords(energyState);
    if (charging) {
        parts.push(charging);
    }

    if (parts.length === 0) {
        return NO_BATTERY_REPORT;
    }
    const sentence = parts.join(', ');
    return `${sentence.charAt(0).toUpperCase()}${sentence.slice(1)}.`;
}
