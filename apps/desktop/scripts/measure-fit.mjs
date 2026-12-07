// Measures how well each weighting of the player's fit score puts the track a DJ really chose
// next to another at the top of the list. Read only: it opens copies of the data it is given,
// and prints counts and rates, never a title or a path.
//
//   node scripts/measure-fit.mjs --db <master.db copy> --embeddings <dir with yamnet-v1.*>
//        [--pairs <matching-pairs.json copy>] [--pool 300] [--shuffles 5]
import { readFileSync } from 'node:fs'
import { createRequire, Module } from 'node:module'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(fileURLToPath(new URL('..', import.meta.url)))
const require = createRequire(import.meta.url)
const { build } = createRequire(require.resolve('vite'))('esbuild')

const args = Object.fromEntries(
  process.argv
    .slice(2)
    .flatMap((a, i, all) => (a.startsWith('--') ? [[a.slice(2), all[i + 1]]] : [])),
)
const POOL = Number(args.pool ?? 300)
const SHUFFLES = Number(args.shuffles ?? 5)
const STEP = 0.05
const TOP = 10
const MIN_SOURCE_POOL = 30
const MAX_SOURCE_POOL = 2000

// The app's own functions are TypeScript, so they are bundled in memory instead of copied: the
// numbers measured are the ones the player will show.
const entry = `
export { fitScore, FIT_WEIGHTS } from ${JSON.stringify(join(root, 'src/shared/fit.ts'))}
export { fitSounds } from ${JSON.stringify(join(root, 'src/shared/similar.ts'))}
export { isVocal } from ${JSON.stringify(join(root, 'src/shared/voice.ts'))}
export { keyHint, bpmShift } from ${JSON.stringify(join(root, 'src/renderer/src/lib/mixTest.ts'))}
export { bpmOf } from ${JSON.stringify(join(root, 'src/renderer/src/lib/triage.ts'))}
export { suggestRoles, withoutSeparators } from ${JSON.stringify(join(root, 'src/renderer/src/lib/sessionTree.ts'))}
export { readRekordboxTree } from ${JSON.stringify(join(root, 'src/main/rekordboxPlaylists.ts'))}
export { readMatchingPairs, readPlayedSequences } from ${JSON.stringify(join(root, 'src/main/rekordboxMatching.ts'))}
export { openRekordboxDb } from ${JSON.stringify(join(root, 'src/main/rekordboxDb.ts'))}
`
const bundled = await build({
  stdin: { contents: entry, resolveDir: root, loader: 'ts' },
  bundle: true,
  write: false,
  format: 'cjs',
  platform: 'node',
  logLevel: 'error',
  external: ['electron', 'better-sqlite3-multiple-ciphers', 'electron-log/main', 'electron-log'],
})
const code = bundled.outputFiles[0].text
const host = new Module(join(root, 'measure-fit.bundle.cjs'))
host.filename = join(root, 'measure-fit.bundle.cjs')
host.paths = Module._nodeModulePaths(root)
host._compile(code, host.filename)
const app = host.exports

const db = app.openRekordboxDb(args.db, { readonly: true })
if (!db) throw new Error('the db copy did not open')

const nfc = (p) => p.normalize('NFC')

function seeded(seed) {
  let s = seed >>> 0
  return () => {
    s = (s + 0x6d2b79f5) >>> 0
    let t = s
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function shuffled(list, rand) {
  const out = [...list]
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1))
    ;[out[i], out[j]] = [out[j], out[i]]
  }
  return out
}

const collection = new Map()
for (const r of db
  .prepare(
    `SELECT c.ID AS id, c.FolderPath AS path, c.BPM AS bpm, k.ScaleName AS key
       FROM djmdContent c LEFT JOIN djmdKey k ON k.ID = c.KeyID
      WHERE coalesce(c.rb_local_deleted, 0) = 0 AND c.FileType <> 25
        AND NOT (c.Length <= 2 AND trim(coalesce(c.Title, '')) = '')`,
  )
  .all()) {
  collection.set(String(r.id), {
    id: String(r.id),
    path: r.path ? nfc(r.path) : '',
    bpm: r.bpm && r.bpm > 0 ? Number((r.bpm / 100).toFixed(2)) : undefined,
    key: r.key?.trim() || undefined,
  })
}
const idOfPath = new Map()
for (const t of collection.values()) if (t.path) idOfPath.set(t.path, t.id)

const embeddingFile = join(args.embeddings, 'yamnet-v1.f32')
const embeddingIndex = JSON.parse(
  readFileSync(join(args.embeddings, 'yamnet-v1.json'), 'utf8'),
).rows
const raw = readFileSync(embeddingFile)
const DIM = 1024
const vectors = new Map()
for (const [path, { row }] of Object.entries(embeddingIndex)) {
  const id = idOfPath.get(nfc(path))
  if (id === undefined || (row + 1) * DIM * 4 > raw.length) continue
  const vec = new Float32Array(
    raw.buffer.slice(raw.byteOffset + row * DIM * 4, raw.byteOffset + (row + 1) * DIM * 4),
  )
  if (!vec.every((x) => x === 0)) vectors.set(id, vec)
}

const tree = app.readRekordboxTree(db)
const roles = app.suggestRoles(app.withoutSeparators(tree))
const sessionIds = Object.entries(roles)
  .filter(([, role]) => role === 'any')
  .map(([id]) => id)
  .sort()
const sessionSet = new Set(sessionIds)

const sourcePools = []
{
  const rows = db
    .prepare(
      `SELECT s.PlaylistID AS pid, s.ContentID AS cid FROM djmdSongPlaylist s
        JOIN djmdPlaylist p ON p.ID = s.PlaylistID
       WHERE coalesce(s.rb_local_deleted, 0) = 0 AND coalesce(p.rb_local_deleted, 0) = 0
         AND p.Attribute IN (0, -128)`,
    )
    .all()
  const byPlaylist = new Map()
  for (const { pid, cid } of rows) {
    const key = String(pid)
    if (sessionSet.has(key)) continue
    if (!collection.has(String(cid))) continue
    if (!byPlaylist.has(key)) byPlaylist.set(key, new Set())
    byPlaylist.get(key).add(String(cid))
  }
  for (const set of byPlaylist.values())
    if (set.size >= MIN_SOURCE_POOL && set.size <= MAX_SOURCE_POOL) sourcePools.push([...set])
  sourcePools.sort((x, y) => x.length - y.length)
}

const pairKey = (a, b) => (a < b ? `${a}|${b}` : `${b}|${a}`)
const truth = new Map()
const note = (a, b, origin, symmetric) => {
  if (a === b || !collection.has(a) || !collection.has(b)) return
  const key = pairKey(a, b)
  const entry = truth.get(key) ?? { origins: new Set(), directed: new Set() }
  entry.origins.add(origin)
  entry.directed.add(`${a}|${b}`)
  if (symmetric) entry.directed.add(`${b}|${a}`)
  truth.set(key, entry)
}
const counts = {
  rekordboxSaved: 0,
  surcoSaved: 0,
  surcoSavedResolved: 0,
  playedSequences: 0,
  playedPairs: 0,
}
for (const [a, b] of app.readMatchingPairs(db)) {
  counts.rekordboxSaved++
  note(a, b, 'saved', true)
}
if (args.pairs) {
  const stored = JSON.parse(readFileSync(args.pairs, 'utf8')).pairs ?? []
  for (const [pa, pb] of stored) {
    counts.surcoSaved++
    const a = idOfPath.get(nfc(pa))
    const b = idOfPath.get(nfc(pb))
    if (a && b) {
      counts.surcoSavedResolved++
      note(a, b, 'saved', true)
    }
  }
}
const sequences = app.readPlayedSequences(db, sessionIds)
counts.playedSequences = sequences.length
for (const seq of sequences)
  for (let i = 0; i + 1 < seq.length; i++) {
    counts.playedPairs++
    note(String(seq[i]), String(seq[i + 1]), 'played', false)
  }

const instances = []
for (const [key, entry] of [...truth].sort(([x], [y]) => (x < y ? -1 : 1))) {
  for (const directed of [...entry.directed].sort()) {
    const [a, b] = directed.split('|')
    instances.push({ a, b, origins: [...entry.origins], fold: parseInt(key.split('|')[0], 10) % 2 })
  }
}

const sourcePoolOf = (b) => sourcePools.find((pool) => pool.includes(b))

const sampleOf = instances.map((inst, n) => {
  const rand = seeded(n + 1)
  const source = sourcePoolOf(inst.b)
  const viaPlaylist = source !== undefined
  const ids = viaPlaylist
    ? source.filter((id) => id !== inst.a)
    : shuffled(
        [...collection.keys()].filter((id) => id !== inst.a && id !== inst.b),
        rand,
      )
        .slice(0, POOL - 1)
        .concat(inst.b)
  const random = shuffled(
    [...collection.keys()].filter((id) => id !== inst.a && id !== inst.b),
    seeded(n + 100001),
  )
    .slice(0, POOL - 1)
    .concat(inst.b)
  return { ...inst, viaPlaylist, pools: { primary: ids, random } }
})

function partsOf(inst, ids) {
  const a = collection.get(inst.a)
  const sounds = app.fitSounds(inst.a, vectors, ids, app.isVocal)
  const byId = new Map(sounds.rows.map((r) => [r.id, r]))
  return ids.map((id) => {
    const t = collection.get(id)
    const s = byId.get(id)
    const hint = app.keyHint(t.key, a.key)
    const shift = app.bpmShift(t.bpm, a.bpm)
    return {
      id,
      complementary: s && sounds.seedVocal !== null ? s.vocal !== sounds.seedVocal : undefined,
      keyFits: hint === null ? undefined : hint === 'fits',
      tempoShift: shift === null ? undefined : shift,
      sound: s?.sound,
    }
  })
}

const rankStats = (better, tied) => {
  let mrr = 0
  for (let r = better + 1; r <= better + tied + 1; r++) mrr += 1 / r
  return {
    top1: better === 0 ? 1 / (tied + 1) : 0,
    top10: Math.min(1, Math.max(0, (TOP - better) / (tied + 1))),
    mrr: mrr / (tied + 1),
  }
}

const NONE = -1
const TEMPO_LIMIT = 6
function scoreOf(p, w) {
  let total = 0
  let sum = 0
  if (p.complementary !== undefined) {
    total += w.type
    sum += w.type * (p.complementary ? 1 : 0)
  }
  if (p.keyFits !== undefined) {
    total += w.key
    sum += w.key * (p.keyFits ? 1 : 0)
  }
  if (p.tempoShift !== undefined && Number.isFinite(p.tempoShift)) {
    total += w.tempo
    sum += w.tempo * Math.min(1, Math.max(0, 1 - Math.abs(p.tempoShift) / TEMPO_LIMIT))
  }
  if (p.sound !== undefined && Number.isFinite(p.sound)) {
    total += w.sound
    sum += w.sound * Math.min(1, Math.max(0, p.sound))
  }
  return total === 0 ? NONE : Math.round((100 * sum) / total)
}

function rankByScore(parts, bId, w) {
  let sb = NONE
  const scores = parts.map((p) => {
    const s = scoreOf(p, w)
    if (p.id === bId) sb = s
    return s
  })
  let better = 0
  let tied = -1
  for (const s of scores) {
    if (s > sb) better++
    else if (s === sb) tied++
  }
  return rankStats(better, tied)
}

const prepared = sampleOf.map((inst) => ({
  inst,
  primary: partsOf(inst, inst.pools.primary),
  random: partsOf(inst, inst.pools.random),
}))

const trackOf = (id) => {
  const t = collection.get(id)
  return { id, meta: { key: t.key, bpm: t.bpm === undefined ? undefined : String(t.bpm) } }
}

// The ranking the player used before Encaje (key fit first, then the smallest tempo gap, rows that
// cannot be judged last), kept here because the app no longer has it and this is the baseline the
// weights are measured against. Its «sounds» and history reasons are left out: they were never
// part of what a row could be judged on from key and tempo.
function bestWithA(tracks, deckA) {
  const byKey = deckA.key !== undefined
  const byTempo = deckA.bpm !== undefined
  return tracks
    .map((track) => {
      const fit = app.keyHint(track.meta?.key, deckA.key)
      const shift = app.bpmShift(app.bpmOf(track) ?? undefined, deckA.bpm)
      const judged = (byKey || byTempo) && (!byKey || fit !== null) && (!byTempo || shift !== null)
      return { track, rank: judged ? { fits: fit === 'fits', shift: shift ?? 0 } : null }
    })
    .sort((a, b) => {
      if (a.rank === null || b.rank === null)
        return (a.rank === null ? 1 : 0) - (b.rank === null ? 1 : 0)
      if (byKey && a.rank.fits !== b.rank.fits) return a.rank.fits ? -1 : 1
      return Math.abs(a.rank.shift) - Math.abs(b.rank.shift)
    })
    .map((entry) => entry.track)
}

function todaysOrder(inst, ids) {
  const a = collection.get(inst.a)
  const deckA = { key: a.key, bpm: a.bpm }
  let top1 = 0
  let top10 = 0
  let mrr = 0
  for (let n = 0; n < SHUFFLES; n++) {
    const order = shuffled(ids, seeded(n * 7919 + 13)).map(trackOf)
    const sorted = bestWithA(order, deckA)
    const rank = sorted.findIndex((t) => t.id === inst.b) + 1
    top1 += rank === 1 ? 1 : 0
    top10 += rank <= TOP ? 1 : 0
    mrr += 1 / rank
  }
  return { top1: top1 / SHUFFLES, top10: top10 / SHUFFLES, mrr: mrr / SHUFFLES }
}

const mean = (list, field) =>
  list.length === 0 ? Number.NaN : list.reduce((s, x) => s + x[field], 0) / list.length
const summarize = (list) => ({
  n: list.length,
  top1: mean(list, 'top1'),
  top10: mean(list, 'top10'),
  mrr: mean(list, 'mrr'),
})
const pct = (x) => `${(100 * x).toFixed(1)}%`
const line = (label, s) =>
  `${label.padEnd(34)} n=${String(s.n).padStart(4)}  top1 ${pct(s.top1).padStart(6)}  top10 ${pct(s.top10).padStart(6)}  MRR ${s.mrr.toFixed(3)}`

const grid = []
const steps = Math.round(1 / STEP)
for (let t = 0; t <= steps; t++)
  for (let k = 0; k + t <= steps; k++)
    for (let m = 0; m + k + t <= steps; m++) {
      const s = steps - t - k - m
      grid.push({ type: t * STEP, key: k * STEP, tempo: m * STEP, sound: s * STEP })
    }

const label = (w) =>
  `type ${w.type.toFixed(2)} key ${w.key.toFixed(2)} tempo ${w.tempo.toFixed(2)} sound ${w.sound.toFixed(2)}`
const out = []
const emit = (text = '') => {
  out.push(text)
  console.log(text)
}

const has = (inst, parts) => {
  const b = parts.find((p) => p.id === inst.b)
  const a = collection.get(inst.a)
  return {
    fingerprint: vectors.has(inst.a) && vectors.has(inst.b),
    keys: a.key !== undefined && b.keyFits !== undefined,
    bpm: a.bpm !== undefined && b.tempoShift !== undefined,
  }
}

const comparable = prepared.filter(({ inst, primary }) => {
  const h = has(inst, primary)
  return h.fingerprint || h.keys || h.bpm
})

emit(`Encaje: medicion de pesos (${new Date().toISOString().slice(0, 10)})`)
emit(`Coleccion: ${collection.size} pistas, ${vectors.size} con huella`)
emit(
  `Listas de sesion (rol "any"): ${sessionIds.length}; secuencias leidas: ${counts.playedSequences}; pares consecutivos: ${counts.playedPairs}`,
)
emit(
  `Pares guardados en rekordbox: ${counts.rekordboxSaved}; en el almacen de Surco: ${counts.surcoSaved} (resueltos a pista: ${counts.surcoSavedResolved})`,
)
emit(`Pares distintos (sin orden): ${truth.size}; casos dirigidos: ${instances.length}`)
emit(
  `Casos con pool de lista de origen: ${sampleOf.filter((s) => s.viaPlaylist).length}; con ${POOL} pistas al azar: ${sampleOf.filter((s) => !s.viaPlaylist).length}`,
)
const fp = comparable.filter(({ inst, primary }) => has(inst, primary).fingerprint).length
const ky = comparable.filter(({ inst, primary }) => has(inst, primary).keys).length
const bp = comparable.filter(({ inst, primary }) => has(inst, primary).bpm).length
const all3 = comparable.filter(({ inst, primary }) => {
  const h = has(inst, primary)
  return h.fingerprint && h.keys && h.bpm
}).length
emit(
  `Casos con alguna parte medible (usables): ${comparable.length}; con huellas: ${fp}; con tonalidades: ${ky}; con BPM: ${bp}; con las tres: ${all3}`,
)
const usablePairs = new Set(comparable.map(({ inst }) => pairKey(inst.a, inst.b))).size
emit(`Pares distintos usables: ${usablePairs}`)
emit()

const groups = {
  'todos los usables': () => true,
  'solo guardados': ({ inst }) => inst.origins.includes('saved'),
  'solo escuchados en sesion': ({ inst }) => !inst.origins.includes('saved'),
  'con huellas en ambas': ({ inst, primary }) => has(inst, primary).fingerprint,
}

const todayAll = new Map()
for (const entry of comparable) {
  todayAll.set(entry, {
    primary: todaysOrder(entry.inst, entry.inst.pools.primary),
    random: todaysOrder(entry.inst, entry.inst.pools.random),
  })
}
const provisional = app.FIT_WEIGHTS
const provisionalStats = new Map(
  comparable.map((e) => [
    e,
    {
      primary: rankByScore(e.primary, e.inst.b, provisional),
      random: rankByScore(e.random, e.inst.b, provisional),
    },
  ]),
)

const sameAsFitScore = comparable.slice(0, 20).every(({ primary }) =>
  primary.every((p) => {
    const expected = app.fitScore(p, provisional)
    return (expected ?? NONE) === scoreOf(p, provisional)
  }),
)
emit(`Comprobacion: la puntuacion en linea coincide con fitScore: ${sameAsFitScore}`)
if (!sameAsFitScore) throw new Error('the inline score drifted from fitScore')
emit()

// A rate means nothing without what chance would give: a pool of n candidates puts B in the
// top 10 by luck 10/n of the time. Each part is also compared on true pairs against the
// candidates of the same pools, to show which ones the DJ's own choices actually lean on.
const chance = (entries, kind) =>
  entries.reduce((s, e) => s + Math.min(1, TOP / e[kind].length), 0) / entries.length
const sizes = comparable.map((e) => e.primary.length).sort((x, y) => x - y)
emit('== Azar y partes ==')
emit(
  `Tamano del pool de lista: mediana ${sizes[Math.floor(sizes.length / 2)]}, p10 ${sizes[Math.floor(sizes.length * 0.1)]}, p90 ${sizes[Math.floor(sizes.length * 0.9)]}; top10 por azar: lista ${pct(chance(comparable, 'primary'))}, pool al azar ${pct(chance(comparable, 'random'))}`,
)
const rate = (list, test) => {
  const known = list.filter((p) => test(p) !== undefined)
  return known.length === 0 ? Number.NaN : known.filter((p) => test(p)).length / known.length
}
for (const [name, test] of [
  ['clave encaja', (p) => p.keyFits],
  [
    'tempo dentro de 3%',
    (p) => (p.tempoShift === undefined ? undefined : Math.abs(p.tempoShift) <= 3),
  ],
  ['tipo complementario', (p) => p.complementary],
  ['sonido en el 20% mas cercano', (p) => (p.sound === undefined ? undefined : p.sound >= 0.8)],
]) {
  const truePairs = comparable.map((e) => e.primary.find((p) => p.id === e.inst.b))
  const others = comparable.flatMap((e) => e.primary.filter((p) => p.id !== e.inst.b))
  const randoms = comparable.flatMap((e) => e.random.filter((p) => p.id !== e.inst.b))
  emit(
    `${name.padEnd(30)} en B real ${pct(rate(truePairs, test))} | resto del pool de lista ${pct(rate(others, test))} | resto del pool al azar ${pct(rate(randoms, test))}`,
  )
}
emit()

for (const poolKind of ['primary', 'random']) {
  emit(
    poolKind === 'primary'
      ? '== Pool: lista de origen de B (o 300 al azar si no hay) =='
      : `== Pool: ${POOL} pistas al azar ==`,
  )
  for (const [name, keep] of Object.entries(groups)) {
    const subset = comparable.filter(keep)
    emit(`-- ${name}`)
    emit(
      line('orden actual (sin motivos)', summarize(subset.map((e) => todayAll.get(e)[poolKind]))),
    )
    emit(
      line('pesos provisionales', summarize(subset.map((e) => provisionalStats.get(e)[poolKind]))),
    )
  }
  emit()
}

const evaluate = (w, subset, poolKind) =>
  summarize(subset.map((e) => rankByScore(e[poolKind], e.inst.b, w)))

const results = grid.map((w) => ({
  w,
  primary: evaluate(w, comparable, 'primary'),
  random: evaluate(w, comparable, 'random'),
}))
const byScore = (r) => r.primary.top10 + r.random.top10 + 0.01 * (r.primary.mrr + r.random.mrr)
results.sort((x, y) => byScore(y) - byScore(x))

emit(
  `== Rejilla de ${grid.length} combinaciones (paso ${STEP}); las 15 mejores por top10 de ambos pools ==`,
)
for (const r of results.slice(0, 15)) {
  emit(
    `${label(r.w)} | lista: top1 ${pct(r.primary.top1)} top10 ${pct(r.primary.top10)} MRR ${r.primary.mrr.toFixed(3)} | azar: top1 ${pct(r.random.top1)} top10 ${pct(r.random.top10)} MRR ${r.random.mrr.toFixed(3)}`,
  )
}
emit()
const worst = results[results.length - 1]
emit(
  `Peor combinacion: ${label(worst.w)} | lista top10 ${pct(worst.primary.top10)} | azar top10 ${pct(worst.random.top10)}`,
)
const spread = results.slice(0, 15)
emit(
  `Rango top10 (lista) entre las 15 mejores: ${pct(Math.min(...spread.map((r) => r.primary.top10)))} a ${pct(Math.max(...spread.map((r) => r.primary.top10)))}`,
)
emit()

const best = results[0]
emit('== Ablacion: una sola parte a la vez (lista / azar top10) ==')
for (const part of ['type', 'key', 'tempo', 'sound']) {
  const w = { type: 0, key: 0, tempo: 0, sound: 0, [part]: 1 }
  const r = {
    primary: evaluate(w, comparable, 'primary'),
    random: evaluate(w, comparable, 'random'),
  }
  emit(
    `${part.padEnd(6)} sola: ${pct(r.primary.top10)} / ${pct(r.random.top10)}  MRR ${r.primary.mrr.toFixed(3)} / ${r.random.mrr.toFixed(3)}`,
  )
}
emit()

emit('== Validacion cruzada (mitades por par, sin mezclar las dos direcciones de un par) ==')
for (const fold of [0, 1]) {
  const train = comparable.filter((e) => e.inst.fold === fold)
  const test = comparable.filter((e) => e.inst.fold !== fold)
  const ranked = grid
    .map((w) => ({
      w,
      s: evaluate(w, train, 'primary').top10 + evaluate(w, train, 'random').top10,
    }))
    .sort((x, y) => y.s - x.s)[0].w
  emit(`Entrena en mitad ${fold} (${train.length} casos): ${label(ranked)}`)
  emit(
    `  prueba (${test.length} casos), lista top10: elegida ${pct(evaluate(ranked, test, 'primary').top10)} | provisional ${pct(evaluate(provisional, test, 'primary').top10)} | actual ${pct(summarize(test.map((e) => todayAll.get(e).primary)).top10)}`,
  )
  emit(
    `  prueba, azar top10:  elegida ${pct(evaluate(ranked, test, 'random').top10)} | provisional ${pct(evaluate(provisional, test, 'random').top10)} | actual ${pct(summarize(test.map((e) => todayAll.get(e).random)).top10)}`,
  )
}
emit()

emit(`== Mejor combinacion: ${label(best.w)} ==`)
emit(line('lista: orden actual', summarize(comparable.map((e) => todayAll.get(e).primary))))
emit(
  line('lista: provisionales', summarize(comparable.map((e) => provisionalStats.get(e).primary))),
)
emit(line('lista: mejor', best.primary))
emit(line('azar: orden actual', summarize(comparable.map((e) => todayAll.get(e).random))))
emit(line('azar: provisionales', summarize(comparable.map((e) => provisionalStats.get(e).random))))
emit(line('azar: mejor', best.random))
emit(
  `Mejor menos provisionales, top10 lista: ${((best.primary.top10 - summarize(comparable.map((e) => provisionalStats.get(e).primary)).top10) * 100).toFixed(1)} puntos`,
)

if (args.out) (await import('node:fs')).writeFileSync(args.out, `${out.join('\n')}\n`)
db.close()
