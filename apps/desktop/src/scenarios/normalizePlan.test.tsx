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

// What the section promises: the gain its sentence announces, and where the line under the
// wave says the track will land.
function readPlan(): Plan {
  const outcome = screen.getByTestId('normalize-outcome')
  const line = screen.getByTestId('waveform-figures').textContent ?? ''
  return {
    kind: outcome.getAttribute('data-plan'),
    gain: figure(outcome.textContent ?? '', /([+-]?\d+\.\d) dB/),
    lufs: figure(line, /→ (-?\d+\.\d) LUFS/),
    peak: figure(line, /→ (-?\d+\.\d) dBTP/),
  }
}

async function openTrack(surco: AppScenario, title: string): Promise<void> {
  await surco.select(title)
  await openSection('editor-normalize')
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

  it('raises a track by the gain it suggests when the suggestion is taken', async () => {
    await openTrack(surco, 'Quiet')
    const action = await screen.findByTestId('normalize-suggest', undefined, { timeout: 30_000 })
    const offered = figure(
      screen.getByRole('button', { name: /^Raise/ }).textContent ?? '',
      /(\d+\.\d) dB/,
    )
    const before = loudness(join(folder, 'Quiet.flac'))
    fireEvent.click(action)
    await waitFor(() => expect(readPlan().gain).toBe(offered))
    const plan = readPlan()
    expect(plan.kind).toBe('gain')
    expect(plan.peak).toBe(-1)
    const out = join(folder, 'Quiet.aiff')
    await convert(surco, out)
    const after = loudness(out)
    expect(Math.abs(after.integrated - before.integrated - offered)).toBeLessThanOrEqual(0.5)
    expect(Math.abs(after.truePeak - plan.peak)).toBeLessThanOrEqual(0.5)
  }, 120_000)
})
