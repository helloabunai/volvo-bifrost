import * as hap from '@homebridge/hap-nodejs';
import type { API, PlatformAccessory, PlatformConfig } from 'homebridge';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { VolvoBifrostPlatform } from '../src/platform.js';
import { StatusReport } from '../src/tiles.js';
import { LogLine, TestAccessory, fakeApi, fakeLog } from './helpers/fakeApi.js';

const { Characteristic, Service, HAPStatus } = hap;
const TOKEN = 'secret-token-value-1234';
const at = '2026-11-27T11:13:49.619Z';
const NO_RESPONSE = HAPStatus.SERVICE_COMMUNICATION_FAILURE;

function report(overrides: Partial<StatusReport> = {}): StatusReport {
    return {
        energy: { batteryLevel: 78, charging: true, pluggedIn: true, updatedAt: at, stale: false },
        doors: { open: false, updatedAt: at, stale: false },
        windows: { open: true, updatedAt: at, stale: false },
        ...overrides,
    };
}

function byName(accessories: PlatformAccessory[], name: string): TestAccessory {
    const found = accessories.find((accessory) => accessory.displayName === name);
    if (!found) {
        throw new Error(`no accessory named ${name}`);
    }
    return found as unknown as TestAccessory;
}

function read(accessory: TestAccessory, service: typeof hap.Service, characteristic: typeof hap.Characteristic) {
    const svc = accessory.getService(service as never);
    if (!svc) {
        throw new Error(`${accessory.displayName} has no ${service.name}`);
    }
    return svc.getCharacteristic(characteristic as never).handleGetRequest();
}

describe('VolvoBifrostPlatform', () => {
    let harness: ReturnType<typeof fakeApi>;
    let lines: LogLine[];
    let respond: () => Promise<Response>;
    let platform: VolvoBifrostPlatform;
    let requests: { url: string; authorization: string | null }[];

    function start(config: Partial<PlatformConfig> = {}, cached: TestAccessory[] = []) {
        const logger = fakeLog();
        lines = logger.lines;
        const fetchFn = (async (input: string | URL | Request, init?: RequestInit) => {
            requests.push({ url: String(input), authorization: new Headers(init?.headers).get('authorization') });
            return respond();
        }) as typeof fetch;
        platform = new VolvoBifrostPlatform(
            logger.log,
            { platform: 'VolvoBifrost', apiToken: TOKEN, url: 'http://127.0.0.1:8090', ...config } as PlatformConfig,
            harness.api,
            fetchFn,
        );
        for (const accessory of cached) {
            platform.configureAccessory(accessory as unknown as PlatformAccessory);
        }
        harness.launch();
    }

    beforeEach(() => {
        harness = fakeApi();
        requests = [];
        respond = async () => Response.json(report());
    });

    afterEach(() => {
        harness.shutdown();
    });

    it('registers the four tiles on launch', async () => {
        start();
        await platform.refresh();
        expect(harness.registered.map((accessory) => accessory.displayName)).toEqual(['Battery', 'Charger', 'Doors', 'Windows']);
        for (const accessory of harness.registered) {
            expect(accessory.UUID).toBe(harness.api.hap.uuid.generate(`volvo-bifrost:${accessory.displayName.toLowerCase()}`));
        }
        expect(requests[0]).toEqual({ url: 'http://127.0.0.1:8090/v1/status', authorization: `Bearer ${TOKEN}` });
    });

    it('maps the status onto HomeKit', async () => {
        start();
        await platform.refresh();
        const tiles = harness.registered;
        const battery = byName(tiles, 'Battery');
        expect(await read(battery, Service.HumiditySensor, Characteristic.CurrentRelativeHumidity)).toBe(78);
        expect(await read(battery, Service.Battery, Characteristic.BatteryLevel)).toBe(78);
        expect(await read(battery, Service.Battery, Characteristic.ChargingState)).toBe(Characteristic.ChargingState.CHARGING);
        expect(await read(battery, Service.Battery, Characteristic.StatusLowBattery)).toBe(
            Characteristic.StatusLowBattery.BATTERY_LEVEL_NORMAL,
        );
        expect(await read(byName(tiles, 'Charger'), Service.OccupancySensor, Characteristic.OccupancyDetected)).toBe(
            Characteristic.OccupancyDetected.OCCUPANCY_DETECTED,
        );
        expect(await read(byName(tiles, 'Doors'), Service.ContactSensor, Characteristic.ContactSensorState)).toBe(
            Characteristic.ContactSensorState.CONTACT_DETECTED,
        );
        expect(await read(byName(tiles, 'Windows'), Service.ContactSensor, Characteristic.ContactSensorState)).toBe(
            Characteristic.ContactSensorState.CONTACT_NOT_DETECTED,
        );
    });

    it('warns when the battery is low', async () => {
        respond = async () =>
            Response.json(report({ energy: { batteryLevel: 15, charging: false, pluggedIn: false, updatedAt: at, stale: false } }));
        start();
        await platform.refresh();
        expect(await read(byName(harness.registered, 'Battery'), Service.Battery, Characteristic.StatusLowBattery)).toBe(
            Characteristic.StatusLowBattery.BATTERY_LEVEL_LOW,
        );
    });

    it('shows No Response for unknown or stale values', async () => {
        respond = async () =>
            Response.json(report({ energy: { batteryLevel: 78, charging: false, pluggedIn: true, updatedAt: at, stale: true } }));
        start();
        await platform.refresh();
        const tiles = harness.registered;
        await expect(read(byName(tiles, 'Battery'), Service.HumiditySensor, Characteristic.CurrentRelativeHumidity)).rejects.toBe(
            NO_RESPONSE,
        );
        await expect(read(byName(tiles, 'Charger'), Service.OccupancySensor, Characteristic.OccupancyDetected)).rejects.toBe(
            NO_RESPONSE,
        );
        expect(await read(byName(tiles, 'Doors'), Service.ContactSensor, Characteristic.ContactSensorState)).toBe(
            Characteristic.ContactSensorState.CONTACT_DETECTED,
        );
    });

    it('shows No Response when the service is unreachable, and warns once', async () => {
        respond = async () => {
            throw new TypeError('fetch failed');
        };
        start();
        await platform.refresh();
        await platform.refresh();
        for (const accessory of harness.registered) {
            const [service, characteristic] = {
                Battery: [Service.HumiditySensor, Characteristic.CurrentRelativeHumidity],
                Charger: [Service.OccupancySensor, Characteristic.OccupancyDetected],
                Doors: [Service.ContactSensor, Characteristic.ContactSensorState],
                Windows: [Service.ContactSensor, Characteristic.ContactSensorState],
            }[accessory.displayName as 'Battery'] as [typeof hap.Service, typeof hap.Characteristic];
            await expect(read(accessory as unknown as TestAccessory, service, characteristic)).rejects.toBe(NO_RESPONSE);
        }
        expect(lines.filter((line) => line.level === 'warn')).toHaveLength(1);
    });

    it('reports a rejected token without logging it', async () => {
        respond = async () => new Response("The API token doesn't match.", { status: 401 });
        start();
        await platform.refresh();
        expect(lines.some((line) => line.level === 'error' && line.message.includes('API token rejected'))).toBe(true);
        expect(lines.some((line) => line.message.includes(TOKEN))).toBe(false);
    });

    it('reuses cached accessories', async () => {
        const cached = ['Battery', 'Charger', 'Doors', 'Windows'].map(
            (name) => new TestAccessory(name, hap.uuid.generate(`volvo-bifrost:${name.toLowerCase()}`)),
        );
        start({}, cached);
        await platform.refresh();
        expect(harness.registered).toEqual([]);
        expect(await read(cached[0], Service.HumiditySensor, Characteristic.CurrentRelativeHumidity)).toBe(78);
    });

    it('does nothing without an apiToken', async () => {
        start({ apiToken: '' });
        await platform.refresh();
        expect(harness.registered).toEqual([]);
        expect(requests).toEqual([]);
        expect(lines.some((line) => line.level === 'error' && line.message.includes('apiToken'))).toBe(true);
    });
});

// Keep the API type in use for readers: the harness stands in for Homebridge's API.
export type { API };
