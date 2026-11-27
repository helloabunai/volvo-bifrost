/*

Responses captured from the real car on 2026-11-27 (VIN and timestamps removed).

*/

export const REAL_ENERGY_STATE = {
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

export const REAL_DOORS = {
    data: {
        centralLock: { timestamp: 't', value: 'LOCKED' },
        frontLeftDoor: { timestamp: 't', value: 'CLOSED' },
        frontRightDoor: { timestamp: 't', value: 'CLOSED' },
        hood: { timestamp: 't', value: 'CLOSED' },
        rearLeftDoor: { timestamp: 't', value: 'CLOSED' },
        rearRightDoor: { timestamp: 't', value: 'CLOSED' },
        tailgate: { timestamp: 't', value: 'CLOSED' },
        tankLid: { timestamp: 't', value: 'UNSPECIFIED' },
    },
};

export const REAL_WINDOWS = {
    data: {
        frontLeftWindow: { timestamp: 't', value: 'CLOSED' },
        frontRightWindow: { timestamp: 't', value: 'CLOSED' },
        rearLeftWindow: { timestamp: 't', value: 'CLOSED' },
        rearRightWindow: { timestamp: 't', value: 'CLOSED' },
        sunroof: { timestamp: 't', value: 'UNSPECIFIED' },
    },
};

// The same body with one field changed.
export function withField(body: { data: Record<string, unknown> }, field: string, value: string): { data: Record<string, unknown> } {
    return { data: { ...body.data, [field]: { timestamp: 't', value } } };
}
