// @vitest-environment jsdom
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

vi.mock('electron', async () => (await import('./electronFake')).electronFake())

import type { NormalizeConfig } from '../shared/types'
import { type AppScenario, openApp, openSection, stepTo } from './app'
import { loudness, makeTrack, scenarioDir } from './fixtures'

const CEILING = -1
const STREAMING: NormalizeConfig = {
  mode: 'loudness',
  targetLufs: -14,
  truePeakDb: CEILING,
  peakDb: -1,
}

// Full-band noise reaches well past its loudest sample between samples, and its two channels
// differ, so neither the true peak nor the mono mix gives away the gain it will get.
const HISS =
  'anoisesrc=color=white:amplitude=0.35:sample_rate=44100:seed=1:duration=8[l];' +
  'anoisesrc=color=white:amplitude=0.2:sample_rate=44100:seed=2:duration=8[r];' +
  '[l][r]amerge=inputs=2'

// A needle dropped half a second in, a second of nothing, then the music, which peaks far
// lower. With the drop cut off the record has room it did not have before.
const NEEDLE_DROP =
  'aevalsrc=0:s=44100:d=0.5[a];' +
  'aevalsrc=0.9*sin(2*PI*1000*t):s=44100:d=0.02[b];' +
  'aevalsrc=0:s=44100:d=1[c];' +
  'aevalsrc=0.2*sin(2*PI*440*t):s=44100:d=8[d];' +
  '[a][b][c][d]concat=n=4:v=0:a=1'

interface Plan {
  kind: string | null
  gain: number
  lufs: number
  peak: number
}

function figure(text: string, pattern: RegExp): number {
  const match = text.match(pattern)
  if (!match) throw new Error(`scenario: no ${pattern} in "${text}"`)
  return Number.parseFloat(match[1])
}

// What the section promises: the plan its sentence announces, and the gain and the levels the
// figures by the wave say the track will land with.
function readPlan(): Plan {
  const outcome = screen.getByTestId('normalize-outcome')
  const line = screen.getByTestId('waveform-figures').textContent ?? ''
  return {
    kind: outcome.getAttribute('data-plan'),
    gain: figure(screen.getByTestId('waveform-gain-delta').textContent ?? '', /([+-]?\d+\.\d)/),
    lufs: figure(line, /→ (-?\d+\.\d) LUFS/),
    peak: figure(line, /→ (-?\d+\.\d) dBTP/),
  }
}

async function openTrack(surco: AppScenario, title: string): Promise<void> {
  await surco.select(title)
  await openSection('editor-normalize')
}

// The room of a track is told while nothing is picked, and these come in on Streaming.
function turnOff(): void {
  fireEvent.click(screen.getByTestId('normalize-option-none'))
}

async function planFor(surco: AppScenario, title: string, target: string): Promise<Plan> {
  await openTrack(surco, title)
  stepTo(screen.getByTestId('normalize-target-lufs') as HTMLInputElement, target)
  await waitFor(() => expect(readPlan().lufs).toBe(Number(target)), { timeout: 30_000 })
  return readPlan()
}

async function convert(surco: AppScenario, out: string): Promise<void> {
  fireEvent.click(screen.getByTestId('process-btn'))
  await waitFor(() => expect(existsSync(out)).toBe(true), { timeout: 60_000 })
  await waitFor(() => expect(screen.queryByTestId('done-more')).not.toBeNull(), {
    timeout: 60_000,
  })
  expect(surco.errors).toEqual([])
}

// The section is the one place a DJ reads what normalizing will do to THIS track
// before any file is touched: one constant gain that leaves the dynamics alone, or a
// limiter holding peaks that would cross the ceiling. It is a prediction computed in the
// renderer, apart from the conversion in main, so nothing but the converted file can say
// whether the promise held.
describe('Read what normalizing will do to a track, then find it done in the file', () => {
  let surco: AppScenario
  let folder: string

  beforeAll(async () => {
    folder = scenarioDir('normalize-plan')
    makeTrack(join(folder, 'Ambient.flac'), { title: 'Ambient', artist: 'A' })
    makeTrack(join(folder, 'Banger.flac'), { title: 'Banger', artist: 'B', signal: 'kick' })
    makeTrack(join(folder, 'Quiet.flac'), { title: 'Quiet', artist: 'C' })
    makeTrack(join(folder, 'Hiss.flac'), { title: 'Hiss', artist: 'D', lavfi: HISS })
    makeTrack(join(folder, 'Record.flac'), { title: 'Record', artist: 'E', lavfi: NEEDLE_DROP })
    surco = await openApp({ settings: { normalize: STREAMING }, destination: 'beside' })
    await surco.drop(folder)
  }, 90_000)

  afterAll(() => {
    surco.close()
  })

  it('lands a track the plan moves with one constant gain at the loudness and peak it names', async () => {
    const plan = await planFor(surco, 'Ambient', '-16')
    expect(plan.kind).toBe('gain')
    const out = join(folder, 'Ambient.aiff')
    await convert(surco, out)
    const measured = loudness(out)
    expect(Math.abs(measured.integrated - plan.lufs)).toBeLessThanOrEqual(0.5)
    expect(Math.abs(measured.truePeak - plan.peak)).toBeLessThanOrEqual(0.5)
  }, 120_000)

  it('holds under the ceiling a track the plan says the limiter will hold', async () => {
    const plan = await planFor(surco, 'Banger', '-10')
    expect(plan.kind).toBe('limited')
    expect(plan.peak).toBe(CEILING)
    const out = join(folder, 'Banger.aiff')
    await convert(surco, out)
    const measured = loudness(out)
    expect(measured.truePeak).toBeLessThanOrEqual(CEILING + 0.1)
    expect(measured.integrated).toBeLessThanOrEqual(plan.lufs + 0.5)
    expect(measured.integrated).toBeGreaterThanOrEqual(plan.lufs - 0.5)
  }, 120_000)

  // The gain comes from the loudest sample while the figures quote the true peak: a track at
  // -4.5 dBTP was promised +3.5 dB and came out +4.3.
  it.each(['Quiet', 'Hiss'])(
    'raises %s by the gain it suggests when the suggestion is taken',
    async (title) => {
      await openTrack(surco, title)
      turnOff()
      await waitFor(
        () => expect(screen.getByTestId('normalize-suggest').textContent).toMatch(/^Raise/),
        { timeout: 30_000 },
      )
      const offered = figure(
        screen.getByTestId('normalize-suggest').textContent ?? '',
        /(\d+\.\d) dB/,
      )
      const before = loudness(join(folder, `${title}.flac`))
      // Sized from the true peak instead, the offer would fall short by this much.
      const betweenSamples = before.truePeak - (CEILING - offered)
      if (title === 'Hiss') expect(betweenSamples).toBeGreaterThan(0.5)
      fireEvent.click(screen.getByTestId('normalize-suggest'))
      await waitFor(() => expect(readPlan().gain).toBe(offered))
      const plan = readPlan()
      expect(plan.kind).toBe('gain')
      const out = join(folder, `${title}.aiff`)
      await convert(surco, out)
      const after = loudness(out)
      expect(Math.abs(after.integrated - before.integrated - offered)).toBeLessThanOrEqual(0.2)
      expect(Math.abs(after.integrated - plan.lufs)).toBeLessThanOrEqual(0.2)
      expect(Math.abs(after.truePeak - plan.peak)).toBeLessThanOrEqual(0.2)
    },
    120_000,
  )

  it('announces the room of a record once its needle drop is trimmed off', async () => {
    await openTrack(surco, 'Record')
    turnOff()
    const suggest = () => screen.findByTestId('normalize-suggest', undefined, { timeout: 30_000 })
    const whole = figure((await suggest()).textContent ?? '', /(\d+\.\d) dB/)
    expect(whole).toBeLessThan(5)
    await openSection('editor-trim')
    const cut = await screen.findByTestId('trim-cut-time-start')
    fireEvent.change(cut, { target: { value: '1.2' } })
    fireEvent.keyDown(cut, { key: 'Enter' })
    fireEvent.blur(cut)
    fireEvent.click(await screen.findByTestId('normalize-suggest', undefined, { timeout: 30_000 }))
    await waitFor(() => expect(readPlan().gain).toBeGreaterThan(10))
    const plan = readPlan()
    const out = join(folder, 'Record.aiff')
    await convert(surco, out)
    const after = loudness(out)
    expect(Math.abs(after.integrated - plan.lufs)).toBeLessThanOrEqual(0.2)
    expect(Math.abs(after.truePeak - plan.peak)).toBeLessThanOrEqual(0.2)
  }, 120_000)
})
