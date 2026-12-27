// Measures, on a copy of a real rekordbox collection, what the app says of each track's grid and
// what Auto and Auto mark would do to it. Read only: it opens the copies it is given and the
// audio they point to, saves nothing, and prints counts, never a title or a path.
//
//   node scripts/measure-grid-cues.mjs --db <master.db copy> --share <share copy> [--help]
import { closeSync, fsyncSync, openSync, writeSync } from 'node:fs'
import { createRequire, Module } from 'node:module'
import { homedir, userInfo } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(fileURLToPath(new URL('..', import.meta.url)))
const require = createRequire(import.meta.url)
const { build } = createRequire(require.resolve('vite'))('esbuild')

// Whatever the app would log may name a file, so nothing reaches the terminal but the report.
const print = (line) => process.stdout.write(`${line}\n`)
const fail = (line) => process.stderr.write(`${line}\n`)
for (const name of ['log', 'info', 'warn', 'error', 'debug', 'trace']) console[name] = () => {}
const unexpected = (err) => {
  fail(`Error inesperado (${err?.code ?? err?.name ?? 'sin código'})`)
  process.exit(1)
}
process.on('uncaughtException', unexpected)
process.on('unhandledRejection', unexpected)

const bundle = async (stdin, plugins = []) => {
  const built = await build({
    stdin: { ...stdin, resolveDir: root, loader: 'ts' },
    bundle: true,
    write: false,
    format: 'cjs',
    platform: 'node',
    logLevel: 'silent',
    packages: 'external',
    plugins,
  })
  const filename = join(root, 'measure-grid-cues.bundle.cjs')
  const host = new Module(filename)
  host.filename = filename
  host.paths = Module._nodeModulePaths(root)
  host._compile(built.outputFiles[0].text, filename)
  return host.exports
}

// The engine the app itself is built with: the private one when it is checked out.
const { autoCueImpl, gridEngineImpl } = await bundle({
  contents: `export { autoCueImpl, gridEngineImpl } from ${JSON.stringify(join(root, 'scripts/autoCueImpl.ts'))}`,
})
const engineEntry = autoCueImpl(root, process.env)
const gridEngineEntry = gridEngineImpl(root, process.env)
const engine = engineEntry.includes(`${join(root, 'brain')}`) ? 'privado' : 'público'

// Electron is not there. settings.ts lays its defaults on the music, home and documents folders
// as it loads, so those answer a folder that cannot exist; every other path throws, so nothing
// reaches the app's data or caches. Its log is silent, and the analysis worker resolves to
// nothing, so the app runs each job inline.
const stand = {
  name: 'corpus-stand-ins',
  setup(b) {
    b.onResolve({ filter: /^@surco\/auto-cue-impl$/ }, () => ({ path: engineEntry }))
    b.onResolve({ filter: /^@surco\/grid-engine-impl$/ }, () => ({ path: gridEngineEntry }))
    b.onResolve({ filter: /^electron$/ }, () => ({ path: 'electron', namespace: 'stand' }))
    b.onResolve({ filter: /^electron-log(\/main)?$/ }, () => ({ path: 'log', namespace: 'stand' }))
    b.onResolve({ filter: /\?nodeWorker$/ }, () => ({ path: 'worker', namespace: 'stand' }))
    b.onLoad({ filter: /.*/, namespace: 'stand' }, ({ path }) => ({
      loader: 'js',
      contents: {
        electron: `module.exports = { app: { isPackaged: false, getPath(name) {
          if (['music', 'home', 'documents'].includes(name)) return '/nonexistent-surco-corpus'
          throw new Error('the corpus script has no app paths') } } }`,
        log: `const silent = new Proxy(function () {}, {
          get: (_t, key) => (key === 'then' || key === '__esModule' ? undefined : silent),
          apply: () => silent,
        })
        module.exports = silent`,
        worker: 'module.exports = {}',
      }[path],
    }))
  },
}

const app = await bundle(
  {
    contents: `
export { exitAfterDrain, runCorpus } from ${JSON.stringify(join(root, 'src/scenarios/gridCueBench/corpus.ts'))}
export { corpusApp } from ${JSON.stringify(join(root, 'src/scenarios/gridCueBench/corpusApp.ts'))}
`,
  },
  [stand],
)

const shown = process.stderr.isTTY
const code = await app.runCorpus(process.argv.slice(2), {
  app: app.corpusApp(engine),
  // The account's own home, which $HOME cannot move, and $HOME's too when it says another.
  homes: [...new Set([userInfo().homedir, homedir()])],
  print,
  fail,
  progress: (done, total) => {
    if (shown) process.stderr.write(`\r${done} / ${total}${done === total ? '\n' : ''}`)
  },
  // Created here and nowhere else, and on disk before the run is declared over.
  writeReport: (path, text) => {
    const fd = openSync(path, 'wx')
    try {
      writeSync(fd, text)
      fsyncSync(fd)
    } finally {
      closeSync(fd)
    }
  },
})
app.exitAfterDrain([process.stdout, process.stderr], (exit) => process.exit(exit), code)
