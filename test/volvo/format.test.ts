import { describe, expect, it } from 'vitest';

import { describeBattery, describeLifetime, maskVin, missingScopes } from '../../src/volvo/format';

describe('maskVin', () => {
    it('keeps only the last 4 characters', () => {
        expect(maskVin('YV1ABCDEFGH123456')).toBe('...3456');
        expect(maskVin('AB')).toBe('...AB');
    });
});

describe('describeLifetime', () => {
    it.each([
        [null, 'no expiry given'],
        [90, '90 s'],
        [300, '5 min'],
        [7200, '2 h'],
        [2_592_000, '30 days'],
    ])('%s -> %s', (seconds, expected) => {
        expect(describeLifetime(seconds)).toBe(expected);
    });
});

describe('describeBattery', () => {
    it('reads the charge level', () => {
        expect(describeBattery({ batteryChargeLevel: { value: 78, unit: 'percentage' } })).toBe('78%');
    });

    it('says when the level is missing', () => {
        expect(describeBattery({})).toBe('not reported');
        expect(describeBattery({ batteryChargeLevel: { status: 'ERROR' } })).toBe('not reported');
    });
});

describe('missingScopes', () => {
    it('lists requested scopes Volvo did not grant', () => {
        expect(missingScopes(['openid', 'a', 'b'], 'openid b')).toEqual(['a']);
    });
});
