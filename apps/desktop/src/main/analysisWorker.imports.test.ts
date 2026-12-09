import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'

// The analysis worker reads every collection, tag, waveform, BPM and key. In the packaged app
// it is a plain Node thread with no 'electron' to require, and electron-log/main requires it:
// one module of its graph importing either takes the whole thread down, and every read fails
// with "No se pudo leer la colección". A dev build or a test never sees it, because there
// node_modules has the electron package, so only the packaged app shows it, as 1.49.0 did.
// A thread logs through threadLog, which hands its lines to the main process.
const MAIN_ONLY = ['electron', 'electron-log', 'electron-log/main']
const ENTRY = join(__dirname, 'analysisWorker.ts')

function resolveLocal(from: string, spec: string): string | null {
  const base = join(dirname(from), spec.replace(/\?.*$/, ''))
  for (const file of [`${base}.ts`, `${base}.tsx`, join(base, 'index.ts'), base]) {
    if (file.endsWith('.ts') && existsSync(file)) return file
  }
  return null
}

function importsOf(source: string): string[] {
  const code = source.replace(/^\s*import\s+type\s[^;]*?from\s+'[^']+'/gm, '')
  const found = [
    ...code.matchAll(/^\s*(?:import|export)\s[^;]*?from\s+'([^']+)'/gm),
    ...code.matchAll(/^\s*import\s+'([^']+)'/gm),
    ...code.matchAll(/\bimport\(\s*'([^']+)'\s*\)/g),
  ]
  return found.map((m) => m[1])
}

function mainOnlyImports(entry: string): string[] {
  const parent = new Map<string, string | null>([[entry, null]])
  const queue = [entry]
  const hits: string[] = []
  while (queue.length > 0) {
    const file = queue.shift() as string
    for (const spec of importsOf(readFileSync(file, 'utf8'))) {
      if (MAIN_ONLY.includes(spec)) {
        const chain = [file]
        for (let up = parent.get(file); up; up = parent.get(up)) chain.push(up)
        hits.push(`${spec} <- ${chain.map((f) => relative(__dirname, f)).join(' <- ')}`)
        continue
      }
      if (!spec.startsWith('.')) continue
      const next = resolveLocal(file, spec)
      if (next && !parent.has(next)) {
        parent.set(next, file)
        queue.push(next)
      }
    }
  }
  return hits
}

describe('analysis worker imports', () => {
  it('never reaches a module only the main process has, so the packaged thread can start', () => {
    expect(mainOnlyImports(ENTRY)).toEqual([])
  })

  it('finds such an import through a chain of local modules', () => {
    expect(mainOnlyImports(join(__dirname, 'rekordboxAnalysisWrite.ts')).length).toBeGreaterThan(0)
  })
})
