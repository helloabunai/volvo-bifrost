import { defineConfig } from 'vitest/config';

// The Homebridge plugin in homebridge-plugin/ has its own package and tests.
export default defineConfig({
    test: {
        include: ['test/**/*.test.ts'],
    },
});
