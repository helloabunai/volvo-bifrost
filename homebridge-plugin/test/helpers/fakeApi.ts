/*

Test stand-in for Homebridge's API object, built on the real HAP library.

Nothing here starts a bridge or advertises anything on the network: accessories
are plain HAP Accessory objects that tests can read characteristics from.

*/

import { EventEmitter } from 'node:events';

import * as hap from '@homebridge/hap-nodejs';
import type { API, Logging, PlatformAccessory } from 'homebridge';

// Just enough of Homebridge's PlatformAccessory for the plugin.
export class TestAccessory {
    readonly hapAccessory: hap.Accessory;
    context: Record<string, unknown> = {};

    constructor(
        readonly displayName: string,
        readonly UUID: string,
    ) {
        this.hapAccessory = new hap.Accessory(displayName, UUID);
    }

    getService(type: Parameters<hap.Accessory['getService']>[0]): hap.Service | undefined {
        return this.hapAccessory.getService(type);
    }

    addService(...args: Parameters<hap.Accessory['addService']>): hap.Service {
        return this.hapAccessory.addService(...args);
    }
}

export function fakeApi(): { api: API; registered: PlatformAccessory[]; launch(): void; shutdown(): void } {
    const emitter = new EventEmitter();
    const registered: PlatformAccessory[] = [];
    const api = Object.assign(emitter, {
        hap,
        platformAccessory: TestAccessory,
        registerPlatformAccessories: (_plugin: string, _platform: string, accessories: PlatformAccessory[]) => {
            registered.push(...accessories);
        },
        unregisterPlatformAccessories: () => undefined,
        updatePlatformAccessories: () => undefined,
    }) as unknown as API;
    return {
        api,
        registered,
        launch: () => emitter.emit('didFinishLaunching'),
        shutdown: () => emitter.emit('shutdown'),
    };
}

export interface LogLine {
    level: string;
    message: string;
}

export function fakeLog(): { log: Logging; lines: LogLine[] } {
    const lines: LogLine[] = [];
    const record = (level: string) => (message: string) => {
        lines.push({ level, message });
    };
    const log = Object.assign(record('log'), {
        info: record('info'),
        warn: record('warn'),
        error: record('error'),
        debug: record('debug'),
        success: record('success'),
        log: (level: string, message: string) => record(level)(message),
        prefix: 'VolvoBifrost',
    }) as unknown as Logging;
    return { log, lines };
}
