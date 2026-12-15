import type { Recipe, SectionKind, SynthTrack, Truth } from './recipe'

const SR = 44100

const BEATS_PER_BAR = { '4/4': 4, '3/4': 3, '6/8': 2 } as const

const HAS_KICK: ReadonlySet<SectionKind> = new Set(['kicks', 'drop', 'outro'])
const HAS_PAD: ReadonlySet<SectionKind> = new Set(['pads', 'break', 'build', 'drop'])
const PAD_GAIN: Record<SectionKind, number> = {
  silence: 0,
  pads: 0.12,
  kicks: 0,
  break: 0.12,
  build: 0.08,
  drop: 0.05,
  outro: 0,
}

// Integer frequencies make one second of the chord an exact period, so the pad is a table lookup
// instead of three sines per sample.
const PAD_TABLE = (() => {
  const table = new Float32Array(SR)
  for (let i = 0; i < SR; i++) {
    const t = (2 * Math.PI * i) / SR
    table[i] = Math.sin(220 * t) + Math.sin(262 * t) + Math.sin(330 * t)
  }
  return table
})()

const sample = (ms: number) => Math.round((ms * SR) / 1000)

function noiseSource(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0
    return (state / 2 ** 32) * 2 - 1
  }
}

// Every instrument is an event written into the buffer, cut at `limit` so nothing rings into the
// next section.
function addKick(out: Float32Array, at: number, limit: number, gain: number): void {
  const end = Math.min(at + Math.floor(SR * 0.25), limit, out.length)
  let phase = 0
  for (let i = at; i < end; i++) {
    const t = (i - at) / SR
    // Starts at the cosine peak so the onset is a step the detector can pin to one sample.
    out[i] += gain * Math.cos(phase) * Math.exp(-t * 14)
    phase += (2 * Math.PI * (45 + 140 * Math.exp(-t * 35))) / SR
  }
}

function addHat(
  out: Float32Array,
  at: number,
  limit: number,
  gain: number,
  rnd: () => number,
): void {
  const end = Math.min(at + Math.floor(SR * 0.05), limit, out.length)
  for (let i = at; i < end; i++) out[i] += gain * rnd() * Math.exp((-(i - at) / SR) * 90)
}

function addBass(out: Float32Array, at: number, limit: number, gain: number, attack: number): void {
  const end = Math.min(at + Math.floor(SR * 0.2), limit, out.length)
  for (let i = at; i < end; i++) {
    const t = (i - at) / SR
    out[i] += gain * Math.sin(2 * Math.PI * 55 * t) * Math.min(1, t * attack) * Math.exp(-t * 8)
  }
}

function addPad(out: Float32Array, from: number, to: number, gain: number): void {
  const ramp = Math.floor(SR * 0.01)
  const end = Math.min(to, out.length)
  for (let i = from; i < end; i++) {
    const edge = Math.min(i - from, end - 1 - i, ramp) / ramp
    out[i] += gain * edge * PAD_TABLE[i % SR]
  }
}

function beatTimes(recipe: Recipe, beatsPerBar: number, total: number): number[] {
  const pickup = recipe.pickupBeats ?? 0
  const changes = recipe.tempo ?? []
  const drift = changes.find((c) => c.kind === 'drift')?.msPerMinute ?? 0
  const bpmAt = (beat: number): number => {
    const bar = Math.floor((beat - pickup) / beatsPerBar)
    const barPosition = (beat - pickup) / beatsPerBar
    let bpm = recipe.bpm
    for (const change of changes) {
      if (change.kind === 'zone' && bar >= change.fromBar) bpm = change.bpm
      if (change.kind === 'ramp' && bar >= change.toBar) bpm = change.toBpm
      if (change.kind === 'ramp' && bar < change.toBar && barPosition >= change.fromBar) {
        const progress = (barPosition - change.fromBar) / (change.toBar - change.fromBar)
        bpm = recipe.bpm + (change.toBpm - recipe.bpm) * progress
      }
    }
    return bpm
  }
  const spliceAt = (beat: number): number =>
    changes.reduce(
      (sum, c) =>
        c.kind === 'splice' && beat >= pickup + c.atBar * beatsPerBar ? sum + c.ms : sum,
      0,
    )
  const origin = (recipe.leadSilenceMs ?? 0) + recipe.firstBeatMs
  const times: number[] = []
  let elapsed = 0
  for (let beat = 0; beat <= total; beat++) {
    times.push(origin + (elapsed + spliceAt(beat)) * (1 + drift / 60000))
    elapsed += 60000 / bpmAt(beat)
  }
  return times
}

export function synthTrack(recipe: Recipe): SynthTrack {
  const beatsPerBar = BEATS_PER_BAR[recipe.meter ?? '4/4']
  const pickup = recipe.pickupBeats ?? 0
  const percussion = recipe.percussion ?? {}
  const barBeats = recipe.sections.reduce((sum, s) => sum + s.bars * beatsPerBar, 0)
  const total = pickup + barBeats
  const ms = beatTimes(recipe, beatsPerBar, total)
  const durationMs = ms[total] + (recipe.tailSilenceMs ?? 0)
  const pcm = new Float32Array(Math.ceil((durationMs * SR) / 1000))
  const rnd = noiseSource(recipe.seed ?? 1)
  const at = (beat: number, fraction: number) =>
    sample(ms[beat] + fraction * (ms[beat + 1] - ms[beat]))

  const sections: Truth['sections'] = []
  const kickMs: number[] = []
  let sound = null as { from: number; until: number } | null
  let bar = 0

  for (const [index, section] of recipe.sections.entries()) {
    const barStart = pickup + bar * beatsPerBar
    const from = index === 0 ? 0 : barStart
    const to = barStart + section.bars * beatsPerBar
    sections.push({ kind: section.kind, fromMs: ms[barStart], bar })
    bar += section.bars
    if (section.kind === 'silence') continue
    sound = { from: sound?.from ?? ms[from], until: ms[to] }
    const limit = sample(ms[to])
    if (HAS_PAD.has(section.kind)) addPad(pcm, sample(ms[from]), limit, PAD_GAIN[section.kind])
    const kicking = HAS_KICK.has(section.kind)
    const growth = (beat: number) => 0.3 + (0.7 * (beat - from)) / (to - from)
    for (let beat = from; beat < to; beat++) {
      if (kicking) {
        kickMs.push(ms[beat])
        addKick(pcm, at(beat, 0), limit, percussion.lateBassLouder ? 0.5 : 0.8)
        if (percussion.denseOffKick)
          for (const f of [0.25, 0.5, 0.75]) addKick(pcm, at(beat, f), limit, 0.4)
        const bassFraction = percussion.lateBassLouder ? 0.25 : 0.5
        const bassGain = percussion.lateBassLouder ? 0.9 : 0.3
        const hasBass =
          section.kind === 'drop' || percussion.offbeatBass || percussion.lateBassLouder
        if (hasBass)
          addBass(
            pcm,
            at(beat, bassFraction),
            limit,
            bassGain,
            percussion.lateBassLouder ? 500 : 200,
          )
      }
      if (kicking && !percussion.sixteenthHats) addHat(pcm, at(beat, 0.5), limit, 0.15, rnd)
      if (section.kind === 'build' || (kicking && percussion.sixteenthHats)) {
        const gain = section.kind === 'build' ? 0.15 * growth(beat) : 0.15
        for (const f of [0, 0.25, 0.5, 0.75]) {
          const late = f % 0.5 === 0 ? 0 : (percussion.shuffle ?? 0) * 0.25
          addHat(pcm, at(beat, f + late), limit, gain, rnd)
        }
      }
    }
  }

  const beats = ms.slice(0, total).map((time, i) => ({
    ms: time,
    beat: ((beatsPerBar - pickup + i) % beatsPerBar) + 1,
  }))
  const zones = [{ fromMs: ms[0], bpm: recipe.bpm }]
  for (const change of recipe.tempo ?? []) {
    if (change.kind === 'zone')
      zones.push({ fromMs: ms[pickup + change.fromBar * beatsPerBar], bpm: change.bpm })
    if (change.kind === 'ramp')
      zones.push({ fromMs: ms[pickup + change.toBar * beatsPerBar], bpm: change.toBpm })
  }
  zones.sort((a, b) => a.fromMs - b.fromMs)

  return {
    pcm,
    sampleRate: 44100,
    truth: {
      beats,
      zones,
      soundFromMs: sound?.from ?? durationMs,
      soundUntilMs: sound?.until ?? durationMs,
      firstKickMs: kickMs[0] ?? null,
      lastKickMs: kickMs[kickMs.length - 1] ?? null,
      sections,
      drops: sections.filter((s) => s.kind === 'drop').map((s) => s.fromMs),
      durationMs,
    },
  }
}

const TAPS = 65
const CUTOFF = 5000 / SR

const DECIMATION_FILTER = (() => {
  const h = new Float32Array(TAPS)
  const centre = (TAPS - 1) / 2
  let sum = 0
  for (let j = 0; j < TAPS; j++) {
    const x = j - centre
    const sinc = x === 0 ? 2 * CUTOFF : Math.sin(2 * Math.PI * CUTOFF * x) / (Math.PI * x)
    const blackman =
      0.42 -
      0.5 * Math.cos((2 * Math.PI * j) / (TAPS - 1)) +
      0.08 * Math.cos((4 * Math.PI * j) / (TAPS - 1))
    h[j] = sinc * blackman
    sum += h[j]
  }
  for (let j = 0; j < TAPS; j++) h[j] /= sum
  return h
})()

export function toDetectorRate(pcm: Float32Array): Float32Array {
  const out = new Float32Array(Math.floor(pcm.length / 4))
  const centre = (TAPS - 1) / 2
  for (let k = 0; k < out.length; k++) {
    let acc = 0
    const start = 4 * k - centre
    for (let j = Math.max(0, -start); j < TAPS && start + j < pcm.length; j++)
      acc += DECIMATION_FILTER[j] * pcm[start + j]
    out[k] = acc
  }
  return out
}
