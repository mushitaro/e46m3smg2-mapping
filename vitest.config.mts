import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';

const r = (p: string) => fileURLToPath(new URL(p, import.meta.url));

export default defineConfig({
    resolve: {
        alias: {
            '@tsunagi/c166': r('./packages/c166/src/index.ts'),
            '@tsunagi/ds2-core': r('./packages/ds2-core/src/index.ts'),
            '@tsunagi/ds2-smg2': r('./packages/ds2-smg2/src/index.ts'),
            '@tsunagi/ds2-smg2-write': r('./packages/ds2-smg2-write/src/index.ts'),
            '@tsunagi/ds2-transport': r('./packages/ds2-transport/src/index.ts'),
            '@tsunagi/vehicle-link': r('./packages/vehicle-link/src/index.ts'),
            '@tsunagi/xdf-engine': r('./packages/xdf-engine/src/index.ts'),
            '@': r('./src'),
        },
    },
    test: {
        include: ['packages/**/*.test.ts', 'src/**/*.test.ts'],
        /**
         * Vendored from upstream byte for byte (scripts/verify-ds2-core-sync.mjs), but it drives the
         * multi-module SimulatedBus of upstream simulator.ts, and simulator.ts is not vendored here: it
         * imports the FTDI simulator (COUPLED_TO_THE_SPLIT). It can run once simulator.ts is vendored.
         */
        exclude: ['**/node_modules/**', 'packages/ds2-core/src/bus.test.ts'],
        environment: 'node',
    },
});
