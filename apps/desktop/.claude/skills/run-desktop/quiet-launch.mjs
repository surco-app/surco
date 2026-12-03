import { execFileSync } from 'node:child_process'
import {
  closeSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  readSync,
  rmSync,
  watch,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { StringDecoder } from 'node:string_decoder'
import { fileURLToPath, pathToFileURL } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))

export const foreground = process.env.SURCO_TEST_FOREGROUND === '1' || process.platform !== 'darwin'

function backgroundElectron(electronPath) {
  const bundle = electronPath.slice(0, electronPath.indexOf('.app/') + '.app'.length)
  const version = readFileSync(join(bundle, 'Contents', 'Info.plist'), 'utf8').match(
    /<key>CFBundleVersion<\/key>\s*<string>([^<]+)<\/string>/,
  )?.[1]
  const dir = join(tmpdir(), `surco-background-electron-${version ?? 'unknown'}`)
  const copy = join(dir, 'Electron.app')
  if (!existsSync(join(dir, 'ready'))) {
    mkdirSync(dir, { recursive: true })
    execFileSync('rm', ['-rf', copy])
    execFileSync('cp', ['-c', '-R', bundle, copy])
    execFileSync('plutil', ['-replace', 'LSUIElement', '-bool', 'true', join(copy, 'Contents', 'Info.plist')])
    execFileSync('codesign', ['--force', '--deep', '--sign', '-', copy], { stdio: 'ignore' })
    writeFileSync(join(dir, 'ready'), version ?? '')
  }
  return join(copy, electronPath.slice(bundle.length + 1))
}

export function quietLaunch(mainEntry, electronPath) {
  if (foreground) return { executablePath: electronPath, entry: mainEntry, env: {} }
  return {
    executablePath: backgroundElectron(electronPath),
    entry: join(here, 'background-entry.mjs'),
    env: { SURCO_MAIN_ENTRY: pathToFileURL(mainEntry).href, SURCO_QUIET_NOTES: dialogNotes() },
  }
}

// A native dialog shown over the hidden window can never be answered by anyone. A notice
// (no buttons or a single one) has only one answer, so it is given and the run goes on; a
// real question or a file picker stops the app, since guessing could quit a DJ program,
// overwrite a file or pick the wrong path.
export function dialogVerdict(name, opts) {
  return name.startsWith('showMessageBox') && (opts.buttons?.length ?? 0) <= 1 ? 'answer' : 'refuse'
}

export function quietLines(write) {
  let pending = ''
  return (chunk) => {
    const lines = (pending + chunk).split('\n')
    pending = lines.pop()
    for (const line of lines) if (line.startsWith('[quiet launch]')) write(line)
  }
}

// Playwright keeps the app's stderr to itself and only hands it over once the app is up, so
// background-entry.mjs also appends its dialog lines to this file, which the script follows
// from before the launch and drains once more on exit, when a refused dialog has just
// closed the app and the script is failing because of it.
let notes = null

function dialogNotes() {
  if (notes) return notes
  const dir = mkdtempSync(join(tmpdir(), 'surco-quiet-notes-'))
  notes = join(dir, 'dialogs.log')
  writeFileSync(notes, '')
  const push = quietLines((line) => process.stderr.write(`${line}\n`))
  const decoder = new StringDecoder('utf8')
  const buf = Buffer.alloc(64 * 1024)
  let offset = 0
  const drain = () => {
    const fd = openSync(notes, 'r')
    try {
      for (let n; (n = readSync(fd, buf, 0, buf.length, offset)) > 0; offset += n)
        push(decoder.write(buf.subarray(0, n)))
    } finally {
      closeSync(fd)
    }
  }
  watch(notes, drain).unref()
  process.on('exit', () => {
    drain()
    rmSync(dir, { recursive: true, force: true })
  })
  return notes
}
