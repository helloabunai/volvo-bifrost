/*

Homebridge platform: four read-only Home tiles for the car.

  Battery   humidity sensor showing the battery %, plus HomeKit's Battery service
            (level, charging state, low-battery warning below 20%)
  Charger   occupancy sensor, "Detected" when plugged in
  Doors     contact sensor, "Open" when any door, the bonnet or the tailgate is open
  Windows   contact sensor, "Open" when any window or the sunroof is open

Every refreshSeconds it reads volvo-bifrost's cached GET /v1/status (which never
calls Volvo) and pushes the values to HomeKit. Anything unknown, stale or
unreachable shows as "No Response" instead of an old value.

*/

import type {
    API,
    Characteristic,
    CharacteristicValue,
    DynamicPlatformPlugin,
    Logging,
    PlatformAccessory,
    PlatformConfig,
    Service,
    WithUUID,
} from 'homebridge';

import { StatusReport, TileValues, tileValues } from './tiles.js';

export const PLUGIN_NAME = 'homebridge-volvo-bifrost';
export const PLATFORM_NAME = 'VolvoBifrost';

const DEFAULT_URL = 'http://127.0.0.1:8090';
const DEFAULT_REFRESH_SECONDS = 60;
const MIN_REFRESH_SECONDS = 30;
const REQUEST_TIMEOUT_MS = 10_000;

type TileName = 'Battery' | 'Charger' | 'Doors' | 'Windows';
const TILES: readonly TileName[] = ['Battery', 'Charger', 'Doors', 'Windows'];

// A characteristic plus how to get its value from the current tile values (null = No Response).
interface Binding {
    characteristic: Characteristic;
    value: (values: TileValues) => CharacteristicValue | null;
}

function message(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}

// HomeKit value for a yes/no tile state; unknown stays null (No Response).
function pick(flag: boolean | null | undefined, whenTrue: number, whenFalse: number): number | null {
    if (flag === null || flag === undefined) {
        return null;
    }
    return flag ? whenTrue : whenFalse;
}

export class VolvoBifrostPlatform implements DynamicPlatformPlugin {
    private readonly url: string;
    private readonly token: string;
    private readonly refreshMs: number;
    private readonly cached = new Map<string, PlatformAccessory>();
    private readonly bindings: Binding[] = [];
    private values: TileValues = tileValues(null);
    private timer: NodeJS.Timeout | undefined;
    private lastProblem: string | null = null;

    constructor(
        private readonly log: Logging,
        config: PlatformConfig,
        private readonly api: API,
        private readonly fetchFn: typeof fetch = fetch,
    ) {
        const url = typeof config.url === 'string' && config.url.trim() !== '' ? config.url.trim() : DEFAULT_URL;
        this.url = url.replace(/\/+$/, '');
        this.token = typeof config.apiToken === 'string' ? config.apiToken.trim() : '';
        const seconds = Number(config.refreshSeconds ?? DEFAULT_REFRESH_SECONDS);
        this.refreshMs = Math.max(MIN_REFRESH_SECONDS, Number.isFinite(seconds) ? seconds : DEFAULT_REFRESH_SECONDS) * 1000;

        if (this.token === '') {
            this.log.error('No apiToken configured: set it to the volvo-bifrost API_TOKEN in the plugin settings.');
            return;
        }

        this.api.on('didFinishLaunching', () => {
            this.setUpTiles();
            void this.refresh();
            this.timer = setInterval(() => void this.refresh(), this.refreshMs);
            this.timer.unref?.();
        });
        this.api.on('shutdown', () => clearInterval(this.timer));
    }

    // Homebridge hands back accessories it restored from its cache.
    configureAccessory(accessory: PlatformAccessory): void {
        this.cached.set(accessory.UUID, accessory);
    }

    // Read the service's cached status once and push it to HomeKit. Never rejects.
    async refresh(): Promise<void> {
        if (this.token === '') {
            return;
        }
        let report: StatusReport | null = null;
        try {
            const response = await this.fetchFn(`${this.url}/v1/status`, {
                headers: { authorization: `Bearer ${this.token}` },
                signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
            });
            if (response.ok) {
                report = (await response.json()) as StatusReport;
                this.recovered();
            } else {
                await response.body?.cancel();
                if (response.status === 401) {
                    this.problem('API token rejected by volvo-bifrost: apiToken must match its API_TOKEN.', 'error');
                } else if (response.status === 503) {
                    this.problem('volvo-bifrost has no car status yet (waiting for its first Volvo poll).', 'warn');
                } else {
                    this.problem(`volvo-bifrost answered HTTP ${response.status}.`, 'warn');
                }
            }
        } catch (error) {
            this.problem(`Can't reach volvo-bifrost at ${this.url}: ${message(error)}`, 'warn');
        }
        this.values = tileValues(report);
        this.push();
    }

    private setUpTiles(): void {
        const added: PlatformAccessory[] = [];
        for (const name of TILES) {
            const uuid = this.api.hap.uuid.generate(`volvo-bifrost:${name.toLowerCase()}`);
            let accessory = this.cached.get(uuid);
            if (!accessory) {
                accessory = new this.api.platformAccessory(name, uuid);
                added.push(accessory);
            }
            this.setInformation(accessory, name);
            if (name === 'Battery') {
                this.setUpBattery(accessory);
            } else if (name === 'Charger') {
                this.setUpCharger(accessory);
            } else {
                this.setUpContact(accessory, name);
            }
        }
        if (added.length > 0) {
            this.api.registerPlatformAccessories(PLUGIN_NAME, PLATFORM_NAME, added);
        }
    }

    private setInformation(accessory: PlatformAccessory, name: TileName): void {
        const { Characteristic: C, Service: S } = this.api.hap;
        accessory
            .getService(S.AccessoryInformation)
            ?.setCharacteristic(C.Manufacturer, 'Volvo')
            .setCharacteristic(C.Model, 'volvo-bifrost')
            .setCharacteristic(C.SerialNumber, `volvo-bifrost-${name.toLowerCase()}`);
    }

    private setUpBattery(accessory: PlatformAccessory): void {
        const { Characteristic: C, Service: S } = this.api.hap;
        const humidity = this.service(accessory, S.HumiditySensor, 'Battery');
        this.bind(humidity, C.CurrentRelativeHumidity, (v) => v.battery?.level ?? null);

        const battery = this.service(accessory, S.Battery, 'Battery');
        this.bind(battery, C.BatteryLevel, (v) => v.battery?.level ?? null);
        this.bind(battery, C.ChargingState, (v) =>
            pick(v.battery?.charging, C.ChargingState.CHARGING, C.ChargingState.NOT_CHARGING),
        );
        this.bind(battery, C.StatusLowBattery, (v) =>
            pick(v.battery?.low, C.StatusLowBattery.BATTERY_LEVEL_LOW, C.StatusLowBattery.BATTERY_LEVEL_NORMAL),
        );
    }

    private setUpCharger(accessory: PlatformAccessory): void {
        const { Characteristic: C, Service: S } = this.api.hap;
        const occupancy = this.service(accessory, S.OccupancySensor, 'Charger');
        this.bind(occupancy, C.OccupancyDetected, (v) =>
            pick(v.charger, C.OccupancyDetected.OCCUPANCY_DETECTED, C.OccupancyDetected.OCCUPANCY_NOT_DETECTED),
        );
    }

    private setUpContact(accessory: PlatformAccessory, name: 'Doors' | 'Windows'): void {
        const { Characteristic: C, Service: S } = this.api.hap;
        const contact = this.service(accessory, S.ContactSensor, name);
        const key = name === 'Doors' ? 'doors' : 'windows';
        // CONTACT_NOT_DETECTED is what HomeKit shows as "Open".
        this.bind(contact, C.ContactSensorState, (v) =>
            pick(v[key], C.ContactSensorState.CONTACT_NOT_DETECTED, C.ContactSensorState.CONTACT_DETECTED),
        );
    }

    private service(accessory: PlatformAccessory, type: WithUUID<typeof Service>, name: string): Service {
        const existing = accessory.getService(type);
        if (existing) {
            return existing;
        }
        // Concrete services (HumiditySensor, Battery, ...) are constructed with just a display name;
        // the base Service type's signature (which also wants a UUID) doesn't say so.
        const ServiceType = type as unknown as new (displayName: string) => Service;
        return accessory.addService(new ServiceType(name));
    }

    private bind(
        service: Service,
        type: WithUUID<new () => Characteristic>,
        value: (values: TileValues) => CharacteristicValue | null,
    ): void {
        const characteristic = service.getCharacteristic(type);
        const binding: Binding = { characteristic, value };
        characteristic.onGet(() => {
            const current = binding.value(this.values);
            if (current === null) {
                throw this.noResponse();
            }
            return current;
        });
        this.bindings.push(binding);
    }

    private push(): void {
        for (const binding of this.bindings) {
            const current = binding.value(this.values);
            binding.characteristic.updateValue(current ?? this.noResponse());
        }
    }

    private noResponse(): Error {
        return new this.api.hap.HapStatusError(this.api.hap.HAPStatus.SERVICE_COMMUNICATION_FAILURE);
    }

    // Log each distinct problem once, not on every refresh.
    private problem(text: string, level: 'warn' | 'error'): void {
        if (text !== this.lastProblem) {
            this.log[level](text);
            this.lastProblem = text;
        }
    }

    private recovered(): void {
        if (this.lastProblem !== null) {
            this.log.info('volvo-bifrost status is back.');
            this.lastProblem = null;
        }
    }
}
