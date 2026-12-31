import { writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const platform = process.env.SURCO_SIMULATE_PLATFORM
const mainEntry = new URL('../../../out/main/index.js', import.meta.url)
const requireFromMain = createRequire(mainEntry)
for (const dep of [
  '@ffprobe-installer/ffprobe',
  'ffmpeg-static',
  'better-sqlite3-multiple-ciphers',
  'node-taglib-sharp',
  'electron-log/main',
  'electron-updater',
]) {
  requireFromMain(dep)
}

Object.defineProperty(process, 'platform', { value: platform })
// Outside the profile, which goes with the script: it is read once the run is over.
process.env.SURCO_SIMULATE_LOG = '/tmp/surco-simulated-calls.log'
writeFileSync(process.env.SURCO_SIMULATE_LOG, '')
process.env.PATH = `${fileURLToPath(new URL('simulate-bin', import.meta.url))}:${process.env.PATH}`
await import(mainEntry.href)
