/*

Human-readable bits for the login command's output.

*/

// VINs identify the car; show only the tail.
export function maskVin(vin: string): string {
    return `...${vin.slice(-4)}`;
}

export function describeLifetime(seconds: number | null): string {
    if (seconds === null) {
        return 'no expiry given';
    }
    if (seconds < 120) {
        return `${Math.round(seconds)} s`;
    }
    if (seconds < 2 * 3600) {
        return `${Math.round(seconds / 60)} min`;
    }
    if (seconds < 2 * 86400) {
        return `${Math.round(seconds / 3600)} h`;
    }
    return `${Math.round(seconds / 86400)} days`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null;
}

// Energy API state: { batteryChargeLevel: { value: 78, unit: 'percentage', status, updatedAt }, ... }
export function describeBattery(energyState: unknown): string {
    const level = isRecord(energyState) ? energyState.batteryChargeLevel : undefined;
    return isRecord(level) && typeof level.value === 'number' ? `${level.value}%` : 'not reported';
}

export function missingScopes(requested: readonly string[], granted: string): string[] {
    const grantedSet = new Set(granted.split(' ').filter(Boolean));
    return requested.filter((scope) => !grantedSet.has(scope));
}
