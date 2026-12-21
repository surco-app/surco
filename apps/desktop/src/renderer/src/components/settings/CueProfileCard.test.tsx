// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Api } from '../../../../preload/api'
import { type CueFlow, MIX_IN, MY_FLOW } from '../../../../shared/cueFlows'
import type { CueProfile, CueProfileRead } from '../../../../shared/cueProfile'
import '../../i18n'
import { installApi } from '../../test/api'
import { CueProfileCard, useCueProfileRead } from './CueProfileCard'

const engine = vi.hoisted(() => ({ canLearn: true }))
vi.mock('../../../../shared/autoCue', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../../shared/autoCue')>()
  return {
    ...actual,
    autoCue: {
      ...actual.autoCue,
      minTasteTracks: 30,
      get canLearn() {
        return engine.canLearn
      },
    },
  }
})

afterEach(cleanup)
afterEach(() => {
  engine.canLearn = true
})

const COUNTDOWN = MY_FLOW.rules[0]

const PROFILE: CueProfile = {
  learnedAt: '2026-10-28T10:00:00.000Z',
  sources: { rekordbox: 1576, edits: 42 },
  taste: null,
  check: {
    tracks: 1618,
    checked: 480,
    before: { found: 0.68, right: 0.68 },
    after: { found: 0.68, right: 0.68 },
  },
  flow: { id: 'learned', name: '', markPoint: true, rules: [COUNTDOWN] },
  coverage: { matching: 1161, marked: 1576 },
  paired: 0.995,
  start: { open: 322, withStart: 44 },
}

const PROFILE_CHECK = {
  tracks: 1618,
  checked: 480,
  before: { found: 0.68, right: 0.68 },
  after: { found: 0.68, right: 0.68 },
}

const read = (over: Partial<CueProfileRead> = {}): CueProfileRead => ({
  profile: null,
  edits: { count: 0, sinceLearn: 0, corrected: 0 },
  marked: 1576,
  ...over,
})

let last: { cueFlows: CueFlow[]; activeCueFlow: string; cueLearnFromEdits: boolean } | null = null

function Harness({ flows = [MIX_IN] }: { flows?: CueFlow[] }) {
  const [draft, setDraft] = useState({
    cueFlows: flows,
    activeCueFlow: MIX_IN.id,
    cueLearnFromEdits: true,
  })
  const [read, onLearned] = useCueProfileRead()
  last = draft
  if (!read) return null
  return (
    <CueProfileCard
      read={read}
      onLearned={onLearned}
      synced={draft}
      patch={(key, value) => setDraft((d) => ({ ...d, [key]: value }))}
    />
  )
}

function setup(first: CueProfileRead, learned: Promise<CueProfile> = Promise.resolve(PROFILE)) {
  let changed: () => void = () => {}
  const api = installApi({
    cueProfile: vi.fn<Api['cueProfile']>(async () => first),
    learnCueProfile: vi.fn<Api['learnCueProfile']>(() => learned),
    onCueProfileChanged: (cb) => {
      changed = cb
      return () => {}
    },
  })
  render(<Harness />)
  return { api, changed: () => changed() }
}

async function openDetails(testid: string): Promise<HTMLElement> {
  fireEvent.click(await screen.findByTestId('cue-profile-details'))
  return screen.getByTestId(testid)
}

describe('CueProfileCard', () => {
  it('heads what it learned with «How you mark» as a section of Settings, and the invitation with its own title before that', async () => {
    setup(read({ profile: PROFILE }))
    await screen.findByTestId('cue-profile-summary')
    expect(screen.getByRole('heading')).toHaveTextContent(/^How you mark$/)
    cleanup()
    setup(read())
    await screen.findByTestId('cue-profile')
    expect(screen.getByRole('heading')).toHaveTextContent('Surco will learn how you mark')
  })

  it('keeps what it learned folded under one line, so the flows stay the main thing, and opens it on request', async () => {
    setup(read({ profile: PROFILE }))
    const toggle = await screen.findByTestId('cue-profile-details')
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByTestId('cue-profile-countdown')).toBeNull()
    fireEvent.click(toggle)
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByTestId('cue-profile-countdown')).toBeInTheDocument()
  })

  it('shows how many saved tracks the DJ corrected, so they can see their corrections are what Auto learns from', async () => {
    setup(read({ profile: PROFILE, edits: { count: 41, sinceLearn: 0, corrected: 12 } }))
    const fact = await openDetails('cue-profile-corrections')
    expect(fact).toHaveTextContent('12')
    expect(fact).toHaveTextContent('41')
  })

  it('leaves the corrections out until the DJ has corrected something, so there is no empty figure to read', async () => {
    setup(read({ profile: PROFILE, edits: { count: 41, sinceLearn: 0, corrected: 0 } }))
    fireEvent.click(await screen.findByTestId('cue-profile-details'))
    expect(screen.queryByTestId('cue-profile-corrections')).toBeNull()
  })

  it('learns again from an icon on the heading line, named Learn again in Surco’s own tooltip and for screen readers', async () => {
    setup(read({ profile: PROFILE }))
    const button = await screen.findByTestId('cue-profile-learn')
    expect(button).toHaveAccessibleName('Learn again')
    expect(button).not.toHaveAttribute('title')
    await waitFor(() => {
      act(() => {
        button.blur()
        button.focus()
      })
      expect(screen.getByRole('tooltip')).toHaveTextContent('Learn again')
    })
  })

  it('names where it learned from inside the summary line instead of a row of chips', async () => {
    setup(read({ profile: PROFILE }))
    const summary = await screen.findByTestId('cue-profile-summary')
    expect(summary).toContainElement(screen.getByTestId('cue-profile-source-rekordbox'))
    expect(summary).toContainElement(screen.getByTestId('cue-profile-source-edits'))
    expect(summary).toHaveTextContent('Surco 42')
  })

  it('tells the DJ Surco will learn on its own, saying how many marked tracks each source has, with no button to press', async () => {
    setup(read({ edits: { count: 3, sinceLearn: 3, corrected: 0 } }))
    const card = await screen.findByTestId('cue-profile')
    expect(card).toHaveTextContent('Surco will learn how you mark')
    expect(screen.getByTestId('cue-profile-source-rekordbox')).toHaveTextContent('1,576')
    expect(screen.getByTestId('cue-profile-source-edits')).toHaveTextContent('3')
    expect(screen.queryByTestId('cue-profile-learn')).toBeNull()
  })

  it('says it learned from every marked track it read, rekordbox and saved together, whatever it tuned Auto on', async () => {
    setup(read({ profile: { ...PROFILE, check: { ...PROFILE_CHECK, tracks: 600 } } }))
    expect(await screen.findByTestId('cue-profile-summary')).toHaveTextContent('1,618 tracks')
    expect(screen.getByTestId('cue-profile-source-rekordbox')).toHaveTextContent('1,576')
    expect(screen.getByTestId('cue-profile-source-edits')).toHaveTextContent('42')
  })

  it('leaves out a source with nothing in it', async () => {
    setup(read())
    await screen.findByTestId('cue-profile')
    expect(screen.queryByTestId('cue-profile-source-edits')).toBeNull()
  })

  it('says Auto uses the general model until there is something to learn from', async () => {
    setup(read({ marked: 0 }))
    expect(await screen.findByTestId('cue-profile-nothing')).toBeInTheDocument()
    expect(screen.queryByTestId('cue-profile-learn')).toBeNull()
  })

  it('learns again on request and then shows what it learned', async () => {
    let finish: (p: CueProfile) => void = () => {}
    const { api } = setup(
      read({ profile: { ...PROFILE, sources: { rekordbox: 10, edits: 0 } } }),
      new Promise((done) => {
        finish = done
      }),
    )
    fireEvent.click(await screen.findByTestId('cue-profile-learn'))
    expect(screen.getByTestId('cue-profile-learn')).toBeDisabled()
    await act(async () => finish(PROFILE))
    expect(api.learnCueProfile).toHaveBeenCalledTimes(1)
    expect(screen.getByTestId('cue-profile-summary')).toHaveTextContent('1,618 tracks')
  })

  it('says how often Auto finds where the DJ marks, and that the general model already fits when nothing was tuned', async () => {
    setup(read({ profile: PROFILE }))
    const auto = await openDetails('cue-profile-auto')
    expect(auto).toHaveTextContent('7 in 10')
    expect(auto).toHaveTextContent('general model already fits')
  })

  it('says Auto was tuned to the DJ and how it did before', async () => {
    const tuned: CueProfile = {
      ...PROFILE,
      taste: { trees: [[[0.5]]], picking: { threshold: 0, spacingBars: 16, maxDrops: 2 } },
      check: {
        tracks: 1618,
        checked: 480,
        before: { found: 0.4, right: 0.2 },
        after: { found: 0.6, right: 0.5 },
      },
    }
    setup(read({ profile: tuned }))
    const auto = await openDetails('cue-profile-auto')
    expect(auto).toHaveTextContent('6 in 10')
    expect(auto).toHaveTextContent('Tuned to you')
    expect(auto).toHaveTextContent('4')
  })

  it('says how often a taste that finds a little less is right, instead of comparing finds', async () => {
    const tuned: CueProfile = {
      ...PROFILE,
      taste: { trees: [[[0.5]]], picking: { threshold: -1, spacingBars: 33, maxDrops: 4 } },
      check: {
        tracks: 1306,
        checked: 380,
        before: { found: 0.77, right: 0.81 },
        after: { found: 0.72, right: 0.86 },
      },
    }
    setup(read({ profile: tuned }))
    const auto = await openDetails('cue-profile-auto')
    expect(auto).toHaveTextContent('7 in 10')
    expect(auto).toHaveTextContent('Tuned to you')
    expect(auto).toHaveTextContent('9 in 10 of its suggestions are right')
    expect(auto).not.toHaveTextContent('Untuned')
  })

  it('says Auto needs more marked tracks before it can be tuned', async () => {
    setup(read({ profile: { ...PROFILE, check: null } }))
    expect(await openDetails('cue-profile-auto')).toHaveTextContent('30')
  })

  it('shows the countdown it learned with its distances and how often a CALL goes under, and the start cue', async () => {
    setup(read({ profile: PROFILE }))
    const countdown = await openDetails('cue-profile-countdown')
    expect(countdown).toHaveTextContent('48 · 32 · 16 bars')
    expect(countdown).toHaveTextContent('99.5')
    expect(screen.getByTestId('cue-profile-start')).toHaveTextContent('44 of 322')
  })

  it('says what makes it learn again without a number that is no longer true, and that other Macs count', async () => {
    setup(read({ profile: PROFILE }))
    const hint = await screen.findByTestId('cue-profile-from-edits-hint')
    expect(hint).toHaveTextContent('other Macs')
    expect(hint).not.toHaveTextContent('every 10')
  })

  it('hides the learning controls when the engine cannot learn', async () => {
    engine.canLearn = false
    setup(read({ profile: PROFILE }))
    await openDetails('cue-profile-countdown')
    expect(screen.queryByTestId('cue-profile-auto')).not.toBeInTheDocument()
    cleanup()
    engine.canLearn = true
    setup(read({ profile: PROFILE }))
    expect(await openDetails('cue-profile-auto')).toBeInTheDocument()
  })

  it('lets the DJ stop Auto from learning from what they save', async () => {
    setup(read({ profile: PROFILE }))
    fireEvent.click(await screen.findByTestId('settings-cue-learn-from-edits'))
    expect(last?.cueLearnFromEdits).toBe(false)
  })

  it('shows a profile learned in the background as soon as it lands', async () => {
    const { api, changed } = setup(read())
    await screen.findByTestId('cue-profile')
    vi.mocked(api.cueProfile).mockResolvedValue(read({ profile: PROFILE }))
    act(() => changed())
    await waitFor(() => expect(screen.getByTestId('cue-profile-summary')).toBeInTheDocument())
  })

  it('says the collection could not be read instead of spinning forever', async () => {
    const locked = Promise.reject(new Error('locked'))
    locked.catch(() => {})
    setup(read({ profile: PROFILE }), locked)
    fireEvent.click(await screen.findByTestId('cue-profile-learn'))
    expect(await screen.findByTestId('cue-profile-failed')).toBeInTheDocument()
    expect(screen.getByTestId('cue-profile-learn')).toBeEnabled()
  })
})

// Settings draws its facts as Properties does: rows split by a hairline, never a dashed card
// for the invitation nor a grid of boxed cells inside the section for what was learned.
describe('CueProfileCard flat rows', () => {
  const framed =
    /(?<![\w:-])(rounded(?:-\w+)?|border-dashed|bg-\[var\(--color-(?:line|panel)\)\])(?![\w-])/

  it('opens the invitation under a hairline like the learned section, with no dashed card', async () => {
    setup(read())
    const section = await screen.findByTestId('cue-profile')
    expect(section.className).not.toMatch(framed)
    expect(section).toHaveClass('border-t', 'border-[var(--color-line)]')
  })

  it('lists what it learned as rows split by hairlines, with no boxed cells', async () => {
    setup(read({ profile: PROFILE, edits: { count: 41, sinceLearn: 0, corrected: 12 } }))
    const fact = await openDetails('cue-profile-countdown')
    const rows = screen.getByTestId('cue-profile-facts')
    expect(rows.className).not.toMatch(framed)
    expect(rows).toHaveClass('-mb-px')
    expect(rows.parentElement).toHaveClass('overflow-hidden')
    expect(fact.className).not.toMatch(framed)
    expect(fact).toHaveClass('border-b', 'border-[var(--color-line)]')
  })
})
