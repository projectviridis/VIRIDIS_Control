import { resolve } from 'node:path';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: { alias: { '@shared': resolve(__dirname, 'src/shared'), '@': resolve(__dirname, 'src/renderer/src') } },
  // fyzikální testy simulují minuty jízdy – při běhu celé sady na pomalejším stroji nestačí výchozích 5 s
  test: { include: ['src/**/*.test.ts'], environment: 'node', testTimeout: 30000 },
});
