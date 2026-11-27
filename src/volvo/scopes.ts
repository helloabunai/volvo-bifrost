/*

OAuth scopes requested at Volvo login.

DEFAULT_SCOPES is everything ticked on the Volvo developer app except the
"restricted" ones (lock, unlock, engine, honk/flash), which may need Volvo's
approval. Volvo granted those for this app (2026-11-27), so the login asks for
LOGIN_SCOPES: both lists.

*/

export const DEFAULT_SCOPES: readonly string[] = [
    'openid',
    'conve:battery_charge_level',
    'conve:brake_status',
    'conve:climatization_start_stop',
    'conve:command_accessibility',
    'conve:commands',
    'conve:connectivity_status',
    'conve:diagnostics_engine_status',
    'conve:diagnostics_workshop',
    'conve:doors_status',
    'conve:engine_status',
    'conve:environment',
    'conve:fuel_status',
    'conve:lock_status',
    'conve:navigation',
    'conve:odometer_status',
    'conve:trip_statistics',
    'conve:tyre_status',
    'conve:vehicle_relation',
    'conve:warnings',
    'conve:windows_status',
    'energy:capability:read',
    'energy:state:read',
];

export const RESTRICTED_SCOPES: readonly string[] = ['conve:lock', 'conve:unlock', 'conve:engine_start_stop', 'conve:honk_flash'];

export const LOGIN_SCOPES: readonly string[] = [...DEFAULT_SCOPES, ...RESTRICTED_SCOPES];
