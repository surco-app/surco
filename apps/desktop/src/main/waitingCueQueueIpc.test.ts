import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ BrowserWindow: { fromWebContents: vi.fn(() => 'window') } }))

import type { DjCueQueueMain } from '../shared/djApi'
import type { QueueApply, RekordboxQueue } from './rekordboxQueue'
import { appliedNotice } from './rekordboxQueueIpc'
import { waitingCueQueueSection } from './waitingCueQueueIpc'

let section: DjCueQueueMain

function register(...args: Parameters<typeof waitingCueQueueSection>): void {
  section = waitingCueQueueSection(...args)
}

const APPLIED: QueueApply = {
  status: 'applied',
  tracks: 1,
  changes: 0,
  notices: [{ code: 'cues-changed', track: 'Pray' }],
  written: [],
  outcomes: [{ id: 'c', applied: false, notices: [{ code: 'cues-changed', track: 'Pray' }] }],
}

function queue() {
  return {
    state: vi.fn(() => ({ tracks: 1, changes: 0, items: [] })),
    settled: vi.fn(async () => {}),
    busy: vi.fn(() => false),
    queuedOps: vi.fn(() => []),
    dropMany: vi.fn(),
    discard: vi.fn(),
    apply: vi.fn<RekordboxQueue['apply']>(async (ensureClosed) =>
      (await ensureClosed()) ? APPLIED : { status: 'refused', reason: 'cancelled' },
    ),
  }
}

describe('waitingCueQueueSection', () => {
  it('shows what waits for Serato to close', () => {
    register(queue(), { isRunning: vi.fn(async () => false) })
    expect(section.read()).toEqual({ tracks: 1, changes: 0, items: [] })
  })

  it('writes now when Serato is closed and answers with what landed', async () => {
    const q = queue()
    register(q, { isRunning: vi.fn(async () => false) })
    expect(await section.apply()).toEqual(appliedNotice(APPLIED))
    expect(q.apply).toHaveBeenCalledWith(expect.any(Function), { manual: true })
  })

  it('never writes while Serato is open, and keeps watching so the save lands once it closes', async () => {
    const onWaiting = vi.fn()
    const isRunning = vi.fn(async () => true)
    register(queue(), { isRunning, onWaiting })
    expect(await section.apply()).toEqual({ refused: 'cancelled' })
    expect(isRunning).toHaveBeenCalled()
    expect(onWaiting).toHaveBeenCalled()
  })

  it('throws away what waits when the DJ discards it', () => {
    const q = queue()
    register(q, { isRunning: vi.fn(async () => false) })
    section.discard()
    expect(q.discard).toHaveBeenCalled()
  })

  it('starts the queue only once the window listens', () => {
    const onReady = vi.fn()
    register(queue(), { isRunning: vi.fn(async () => false), onReady })
    section.ready()
    expect(onReady).toHaveBeenCalled()
  })

  // A conversion held pending on this queue is checked once it applies by hand, and an apply
  // that throws or a discarded queue never leaves it pending.
  it('tells the verification how an apply by hand went', async () => {
    const onSettled = vi.fn()
    register(queue(), { isRunning: vi.fn(async () => false), onSettled })
    await section.apply()
    expect(onSettled).toHaveBeenCalledWith(APPLIED)
  })

  it('tells the verification an apply by hand threw', async () => {
    const onSettled = vi.fn()
    const q = queue()
    q.apply.mockRejectedValueOnce(new Error('disk gone'))
    register(q, { isRunning: vi.fn(async () => false), onSettled })
    await expect(section.apply()).rejects.toThrow('disk gone')
    expect(onSettled).toHaveBeenCalledWith('threw')
  })

  it('tells the verification the queue was discarded', async () => {
    const onDiscarded = vi.fn()
    const q = queue()
    register(q, { isRunning: vi.fn(async () => false), onDiscarded })
    await section.discard()
    expect(q.discard).toHaveBeenCalled()
    expect(onDiscarded).toHaveBeenCalled()
  })

  it('hands the Serato and VirtualDJ queues to the verification', () => {
    const source = readFileSync(join(__dirname, 'index.ts'), 'utf-8')
    expect(source).toMatch(
      /const queueSettled: ProgramQueueDeps\['settled'\] = \(program, result\) => \{\s+queueChecks\.settled\(program, result\)/,
    )
    expect(source).toMatch(
      /const queueDiscarded = \(program: CueProgram\): void => \{\s+queueChecks\.discarded\(program\)/,
    )
    for (const program of ['serato', 'virtualdj'])
      expect(source).toMatch(
        new RegExp(
          `cueQueue: waitingCueQueueSection\\(${program}CueQueue, \\{[^}]*onSettled: \\(result\\) => queueSettled\\('${program}', result\\),\\s+onDiscarded: \\(\\) => queueDiscarded\\('${program}'\\),`,
        ),
      )
  })
})
