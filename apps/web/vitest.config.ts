import { resolve } from 'node:path'
import { defineConfig } from 'vitest/config'
import { jsonDigests } from './vite.config'

export default defineConfig({
  plugins: [jsonDigests()],
  // The tests that read the desktop app's own rules reach its grid engine, which the app picks
  // at build time. The website never has the private one, so it gets the basic engine.
  resolve: {
    alias: {
      '@surco/grid-engine-impl': resolve(__dirname, '../desktop/src/shared/gridEngine/basic.ts'),
      '@surco/shared': resolve(__dirname, '../desktop/src/shared'),
    },
  },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
    // spectrumDuotone builds its ramp from index.css?raw; vitest empties CSS modules unless
    // they are listed here.
    css: { include: [/index\.css/] },
  },
})
