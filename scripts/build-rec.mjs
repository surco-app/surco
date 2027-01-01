#!/usr/bin/env node
// Builds surco-rec, the recorder (apps/desktop/native/surco-rec), for THIS machine into
// apps/desktop/resources/rec/. Same pinned Rust as baken, so one toolchain builds both.
// On Linux it does nothing, since the recorder exists on macOS and Windows only.
// REC_TEST=1 also runs its tests.
import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdirSync, readFileSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

if (process.platform === 'linux') {
  console.log('surco-rec: macOS and Windows only, nothing to build')
  process.exit(0)
}

const desktop = join(dirname(fileURLToPath(import.meta.url)), '../apps/desktop')
const source = join(desktop, 'native/surco-rec')
const out = join(desktop, 'resources/rec')
const toolchain = readFileSync(join(desktop, 'vendor/baken/RUST_TOOLCHAIN'), 'utf8').trim()
const exe = process.platform === 'win32' ? 'surco-rec.exe' : 'surco-rec'

const run = (cmd, args) => execFileSync(cmd, args, { cwd: source, stdio: 'inherit' })

run('rustup', ['toolchain', 'install', toolchain, '--profile', 'minimal'])
if (process.env.REC_TEST === '1') run('cargo', [`+${toolchain}`, 'test', '--release', '--locked'])
run('cargo', [`+${toolchain}`, 'build', '--release', '--locked'])
rmSync(out, { recursive: true, force: true })
mkdirSync(out, { recursive: true })
copyFileSync(join(source, 'target/release', exe), join(out, exe))
console.log(`surco-rec (Rust ${toolchain}) -> ${join(out, exe)}`)
