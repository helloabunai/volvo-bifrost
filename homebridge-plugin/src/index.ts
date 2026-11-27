/*

homebridge-volvo-bifrost: private Homebridge plugin, never published.
Home tiles (battery, charger, doors, windows) from a volvo-bifrost service.

*/

import type { API } from 'homebridge';

import { PLATFORM_NAME, VolvoBifrostPlatform } from './platform.js';

export default (api: API): void => {
    api.registerPlatform(PLATFORM_NAME, VolvoBifrostPlatform);
};
