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

// Three notes of a few voices each beat together on a short common period, a pulse the grid
// detector locks onto in every kickless stretch (220/262/330 Hz repeated every half second).
// Eight voices a note, detuned by up to 3 Hz with random phases, beat on no period a beat or a
// bar could have. Every voice is a whole number of cycles in PAD_SECONDS, so the pad is still a
// table lookup and the same for every seed.
const PAD_SECONDS = 16
const PAD_NOTES = [220, 261.625, 329.625]
const PAD_VOICES = 8
const PAD_DETUNE_HZ = 3
const PAD_TABLE = (() => {
  const table = new Float64Array(SR * PAD_SECONDS)
  const rnd = noiseSource(7)
  const scale = Math.sqrt(1 / PAD_VOICES)
  for (const note of PAD_NOTES)
    for (let v = 0; v < PAD_VOICES; v++) {
      const hz = note + Math.round(rnd() * PAD_DETUNE_HZ * PAD_SECONDS) / PAD_SECONDS
      const step = (2 * Math.PI * hz) / SR
      const phase = Math.PI * (rnd() + 1)
      // A rotating phasor instead of a sine per sample: the table builds once per process.
      let re = Math.cos(phase)
      let im = Math.sin(phase)
      const cos = Math.cos(step)
      const sin = Math.sin(step)
      for (let i = 0; i < table.length; i++) {
        table[i] += scale * im
        const next = re * cos - im * sin
        im = re * sin + im * cos
        re = next
      }
    }
  return Float32Array.from(table)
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

// The pad fades only where it really starts or stops: between two sections that both carry it,
// a fade out and in would notch the downbeat, and a jump from one section's level to the next
// would step it, both an onset no real pad has. So it ramps from the level it had before.
function addPad(
  out: Float32Array,
  from: number,
  to: number,
  gain: number,
  fades: { fromGain: number; out: boolean },
): void {
  const ramp = Math.floor(SR * 0.01)
  const end = Math.min(to, out.length)
  for (let i = from; i < end; i++) {
    const rise = Math.min(i - from, ramp) / ramp
    const fall = fades.out ? Math.min(end - 1 - i, ramp) / ramp : 1
    const level = (fades.fromGain + (gain - fades.fromGain) * rise) * fall
    out[i] += level * PAD_TABLE[i % PAD_TABLE.length]
  }
}

interface BeatClock {
  ms: number[]
  // Beat times before any splice: sub-beat events interpolate on these so a splice never stretches
  // the beat that ends at it.
  unspliced: number[]
  driftFactor: number
  bpmAt: (beat: number) => number
}

function beatClock(recipe: Recipe, beatsPerBar: number, total: number): BeatClock {
  const pickup = recipe.pickupBeats ?? 0
  const changes = recipe.tempo ?? []
  const driftFactor = 1 + (changes.find((c) => c.kind === 'drift')?.msPerMinute ?? 0) / 60000
  // Changes compose in the order they are listed: a ramp starts from the tempo the earlier
  // changes left at its first bar.
  const bpmWith = (count: number, barPosition: number): number => {
    let bpm = recipe.bpm
    for (const [k, change] of changes.slice(0, count).entries()) {
      if (change.kind === 'zone' && barPosition >= change.fromBar) bpm = change.bpm
      if (change.kind === 'ramp') {
        if (barPosition >= change.toBar) bpm = change.toBpm
        else if (barPosition >= change.fromBar) {
          const from = bpmWith(k, change.fromBar)
          const progress = (barPosition - change.fromBar) / (change.toBar - change.fromBar)
          bpm = from + (change.toBpm - from) * progress
        }
      }
    }
    return bpm
  }
  const bpmAt = (beat: number) => bpmWith(changes.length, (beat - pickup) / beatsPerBar)
  const spliceAt = (beat: number): number =>
    changes.reduce(
      (sum, c) =>
        c.kind === 'splice' && beat >= pickup + c.atBar * beatsPerBar ? sum + c.ms : sum,
      0,
    )
  const origin = (recipe.leadSilenceMs ?? 0) + recipe.firstBeatMs
  const ms: number[] = []
  const unspliced: number[] = []
  let elapsed = 0
  for (let beat = 0; beat <= total; beat++) {
    unspliced.push(origin + elapsed * driftFactor)
    ms.push(origin + elapsed * driftFactor + spliceAt(beat))
    elapsed += 60000 / bpmAt(beat)
  }
  return { ms, unspliced, driftFactor, bpmAt }
}

function zonesOf(
  recipe: Recipe,
  clock: BeatClock,
  beatsPerBar: number,
  pickup: number,
): Truth['zones'] {
  const bars = new Set<number>()
  for (const change of recipe.tempo ?? []) {
    if (change.kind === 'zone') bars.add(change.fromBar)
    if (change.kind === 'splice') bars.add(change.atBar)
    if (change.kind === 'ramp')
      for (let bar = change.fromBar; bar <= change.toBar; bar++) bars.add(bar)
  }
  if (pickup > 0) bars.add(0)
  const zoneAt = (beat: number) => ({
    fromMs: clock.ms[beat],
    bpm: clock.bpmAt(beat) / clock.driftFactor,
  })
  return [
    zoneAt(0),
    ...[...bars]
      .filter((bar) => bar > 0 || pickup > 0)
      .sort((x, y) => x - y)
      .map((bar) => zoneAt(pickup + bar * beatsPerBar)),
  ]
}

// A drop stacks kick, hat and pad on beat 1 and can pass full scale, which a 16-bit WAV would clip.
// Only an overshooting track is scaled, and the scale depends on nothing but its own samples.
function limitPeak(pcm: Float32Array): void {
  let peak = 0
  for (let i = 0; i < pcm.length; i++) peak = Math.max(peak, Math.abs(pcm[i]))
  if (peak <= 1) return
  const scale = 0.99 / peak
  for (let i = 0; i < pcm.length; i++) pcm[i] *= scale
}

export function synthTrack(recipe: Recipe): SynthTrack {
  const beatsPerBar = BEATS_PER_BAR[recipe.meter ?? '4/4']
  const pickup = recipe.pickupBeats ?? 0
  const percussion = recipe.percussion ?? {}
  const barBeats = recipe.sections.reduce((sum, s) => sum + s.bars * beatsPerBar, 0)
  const total = pickup + barBeats
  const clock = beatClock(recipe, beatsPerBar, total)
  const { ms } = clock
  const durationMs = ms[total] + (recipe.tailSilenceMs ?? 0)
  const pcm = new Float32Array(Math.ceil((durationMs * SR) / 1000))
  const rnd = noiseSource(recipe.seed ?? 1)
  const at = (beat: number, fraction: number) =>
    sample(ms[beat] + fraction * (clock.unspliced[beat + 1] - clock.unspliced[beat]))

  const sections: Truth['sections'] = []
  const kickMs: number[] = []
  let soundFrom: number | undefined
  let soundUntil: number | undefined
  let bar = 0

  for (const [index, section] of recipe.sections.entries()) {
    const barStart = pickup + bar * beatsPerBar
    const from = index === 0 ? 0 : barStart
    const to = barStart + section.bars * beatsPerBar
    sections.push({ kind: section.kind, fromMs: ms[barStart], bar })
    bar += section.bars
    if (section.kind === 'silence') continue
    soundFrom ??= ms[from]
    soundUntil = ms[to]
    const limit = sample(ms[to])
    const padded = (i: number) => HAS_PAD.has(recipe.sections[i]?.kind)
    if (padded(index))
      addPad(pcm, sample(ms[from]), limit, PAD_GAIN[section.kind], {
        fromGain: padded(index - 1) ? PAD_GAIN[recipe.sections[index - 1].kind] : 0,
        out: !padded(index + 1),
      })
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
    beat: ((((beatsPerBar - pickup + i) % beatsPerBar) + beatsPerBar) % beatsPerBar) + 1,
  }))
  const zones = zonesOf(recipe, clock, beatsPerBar, pickup)

  limitPeak(pcm)

  return {
    pcm,
    sampleRate: 44100,
    truth: {
      beats,
      zones,
      soundFromMs: soundFrom ?? durationMs,
      soundUntilMs: soundUntil ?? durationMs,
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
