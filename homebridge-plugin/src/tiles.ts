/*

What each Home tile should show, from volvo-bifrost's GET /v1/status.

The status JSON types are copied here (not imported) so the plugin stays a
self-contained package. null means "don't show a value": the tile then says
"No Response" rather than showing something old or made up.

*/

export interface EnergySection {
    batteryLevel: number | null;
    charging: boolean | null;
    pluggedIn: boolean | null;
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
    error?: string;
}

// Battery below this many percent shows HomeKit's low-battery warning.
export const LOW_BATTERY = 20;

export interface TileValues {
    battery: { level: number; charging: boolean; low: boolean } | null;
    // Plugged in.
    charger: boolean | null;
    // Any door, the bonnet or the tailgate open.
    doors: boolean | null;
    // Any window or the sunroof open.
    windows: boolean | null;
}

// A section that's missing or stale has nothing worth showing.
function fresh<T extends { stale: boolean }>(section: T | null | undefined): T | null {
    return section && !section.stale ? section : null;
}

export function tileValues(report: StatusReport | null): TileValues {
    const energy = fresh(report?.energy);
    const doors = fresh(report?.doors);
    const windows = fresh(report?.windows);

    const level = energy?.batteryLevel ?? null;
    return {
        battery: level === null ? null : { level, charging: energy?.charging === true, low: level < LOW_BATTERY },
        charger: energy?.pluggedIn ?? null,
        doors: doors?.open ?? null,
        windows: windows?.open ?? null,
    };
}
