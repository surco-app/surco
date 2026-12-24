// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { cleanup, render, screen, within } from '@testing-library/react'
import type React from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { LoudnessResult, NormalizeConfig } from '../../../shared/types'
import '../i18n'
import { LoudnessReadout } from './LoudnessReadout'
import { LoudnessSkeleton } from './LoudnessSkeleton'

afterEach(cleanup)

const loud: LoudnessResult = {
  integratedLufs: -16.3,
  truePeakDb: -3.3,
  lra: 6.8,
  channelBalanceDb: 0.3,
  dcOffset: 0.001,
  crestDb: 17.3,
  noiseFloorDb: -60,
}

const club: NormalizeConfig = { mode: 'loudness', targetLufs: -13, truePeakDb: -1, peakDb: -1 }
const off: NormalizeConfig = { ...club, mode: 'none' }

function Readout({
  samplePeakDb = null,
  ...props
}: Omit<React.ComponentProps<typeof LoudnessReadout>, 'levels' | 'loudness'> & {
  loudness: LoudnessResult
  samplePeakDb?: number | null
}): React.JSX.Element {
  return <LoudnessReadout levels={{ ...props.loudness, samplePeakDb }} {...props} />
}

// The estimates used to sit in italics with a footnote legend at the very bottom
// explaining what the italics meant. The arrow carries that meaning inline: it only
// appears on the figures the conversion moves, and the figures it cannot move say "="
// instead of a shifted number the converted file would contradict.
describe('LoudnessReadout estimates', () => {
  it('draws an arrow only on the figures the conversion moves', () => {
    render(<Readout loudness={loud} normalize={club} onShowHelp={vi.fn()} />)
    const lufs = screen.getByTestId('loudness-estimate-lufs').textContent ?? ''
    expect(lufs).toContain('→')
    expect(lufs).toContain('-13.0')
    cleanup()
    render(
      <Readout loudness={loud} normalize={{ ...club, targetLufs: -14.3 }} onShowHelp={vi.fn()} />,
    )
    expect(screen.getByTestId('loudness-estimate-range').textContent).toBe('=')
  })

  it('labels the two columns in the subhead instead of a footnote legend', () => {
    render(<Readout loudness={loud} normalize={club} onShowHelp={vi.fn()} />)
    expect(screen.getByTestId('loudness-after-header').textContent).toContain('after converting')
    expect(screen.queryByTestId('loudness-estimate-legend')).not.toBeInTheDocument()
  })

  it('shows neither arrows nor the column label with normalization off', () => {
    render(<Readout loudness={loud} normalize={off} onShowHelp={vi.fn()} />)
    expect(screen.queryByTestId('loudness-after-header')).not.toBeInTheDocument()
    expect(screen.queryByTestId('loudness-estimate-lufs')).not.toBeInTheDocument()
  })
})

// The DC offset is a constant added to every sample, so the gain scales it like any other
// level: "=" was false the moment the conversion applied gain. And a limiter holds the
// peaks back while the body takes the full gain, so the peak-to-RMS distance shrinks.
describe('LoudnessReadout estimates that ride the gain', () => {
  const linear: NormalizeConfig = { ...club, targetLufs: -14.3 }

  it('scales the DC offset with the applied gain', () => {
    render(
      <Readout loudness={{ ...loud, dcOffset: 0.02 }} normalize={linear} onShowHelp={vi.fn()} />,
    )
    expect(screen.getByTestId('loudness-estimate-dc').textContent).toBe('→ 2.5%')
  })

  it('offers no DC estimate once the limiter makes the gain uneven', () => {
    render(<Readout loudness={{ ...loud, dcOffset: 0.02 }} normalize={club} onShowHelp={vi.fn()} />)
    expect(screen.queryByTestId('loudness-estimate-dc')).not.toBeInTheDocument()
  })

  it('offers no DC estimate when each channel takes its own gain', () => {
    render(
      <Readout
        loudness={{ ...loud, dcOffset: 0.02 }}
        normalize={{ ...club, mode: 'peak', peakDb: -1, peakPerChannel: true }}
        onShowHelp={vi.fn()}
      />,
    )
    expect(screen.queryByTestId('loudness-estimate-dc')).not.toBeInTheDocument()
  })

  it('still lands the DC offset on zero when centring is ticked', () => {
    render(
      <Readout
        loudness={{ ...loud, dcOffset: 0.02 }}
        normalize={{ ...club, removeDcOffset: true }}
        onShowHelp={vi.fn()}
      />,
    )
    expect(screen.getByTestId('loudness-estimate-dc').textContent).toBe('→ 0.0%')
  })

  it('keeps dynamics unchanged under a constant gain, and drops the claim under the limiter', () => {
    render(<Readout loudness={loud} normalize={linear} onShowHelp={vi.fn()} />)
    expect(screen.getByTestId('loudness-estimate-crest').textContent).toBe('=')
    cleanup()
    render(<Readout loudness={loud} normalize={club} onShowHelp={vi.fn()} />)
    expect(screen.queryByTestId('loudness-estimate-crest')).not.toBeInTheDocument()
  })

  // The limiter pulls the loud passages down while the quiet ones take the full gain: the
  // range shrinks, and a balance that differs between loud and quiet passages is weighted
  // differently, so "=" there was a claim the converted file could contradict.
  it('drops the range and balance claims under the limiter', () => {
    render(<Readout loudness={loud} normalize={club} onShowHelp={vi.fn()} />)
    expect(screen.queryByTestId('loudness-estimate-range')).not.toBeInTheDocument()
    expect(screen.queryByTestId('loudness-estimate-balance')).not.toBeInTheDocument()
  })
})

// The Normalize section announces the same conversion from the loudest sample, so this table
// has to as well or the editor shows two results for one file.
describe('LoudnessReadout peak estimates', () => {
  const peak: NormalizeConfig = { ...club, mode: 'peak' }

  it('sizes the gain from the sample peak and lets the true peak land past the target', () => {
    render(<Readout samplePeakDb={-4} loudness={loud} normalize={peak} onShowHelp={vi.fn()} />)
    expect(screen.getByTestId('loudness-estimate-lufs')).toHaveTextContent('→ -13.3')
    expect(screen.getByTestId('loudness-estimate-peak')).toHaveTextContent('→ -0.3')
    expect(screen.getByTestId('loudness-estimate-noise')).toHaveTextContent('→ -57.0')
  })

  it('estimates nothing until the sample peak is known', () => {
    render(<Readout loudness={loud} normalize={peak} onShowHelp={vi.fn()} />)
    expect(screen.queryByTestId('loudness-estimate-lufs')).not.toBeInTheDocument()
  })
})

describe('LoudnessReadout silent channel', () => {
  it('says the left channel has no signal in place of the balance row', () => {
    render(
      <Readout
        loudness={{ ...loud, channelBalanceDb: null, silentChannel: 'left' }}
        normalize={off}
        onShowHelp={vi.fn()}
      />,
    )
    const row = screen.getByTestId('loudness-silent-channel')
    expect(row.textContent).toContain('Left has no signal')
    expect(row.getAttribute('data-grade')).toBe('bad')
    expect(screen.queryByTestId('loudness-pill-balance')).not.toBeInTheDocument()
  })

  it('says the right channel has no signal', () => {
    render(
      <Readout
        loudness={{ ...loud, channelBalanceDb: null, silentChannel: 'right' }}
        normalize={off}
        onShowHelp={vi.fn()}
      />,
    )
    expect(screen.getByTestId('loudness-silent-channel').textContent).toContain(
      'Right has no signal',
    )
  })

  it('draws no such row when the field is null, so a healthy file claims nothing', () => {
    render(
      <Readout loudness={{ ...loud, silentChannel: null }} normalize={off} onShowHelp={vi.fn()} />,
    )
    expect(screen.queryByTestId('loudness-silent-channel')).not.toBeInTheDocument()
    expect(screen.getByTestId('loudness-pill-balance')).toBeInTheDocument()
  })

  it('treats a result cached before the field existed as having no silent channel', () => {
    render(
      <Readout
        loudness={{ ...loud, channelBalanceDb: null }}
        normalize={off}
        onShowHelp={vi.fn()}
      />,
    )
    expect(screen.queryByTestId('loudness-silent-channel')).not.toBeInTheDocument()
  })
})

// The verdict was colour alone (the dot and the figure) and its explanation sits in a
// hover tooltip no keyboard or screen reader reaches: a colour-blind user saw three
// identical dots, and assistive tech read a bare number with no judgement. Each cell now
// names its grade in text and draws each flagged grade in its own shape.
describe('LoudnessReadout verdict without colour', () => {
  const mixed: LoudnessResult = { ...loud, integratedLufs: -12, truePeakDb: -0.5, lra: 2 }

  it('names the grade of every cell in text', () => {
    render(<Readout loudness={mixed} normalize={off} onShowHelp={vi.fn()} />)
    expect(within(screen.getByTestId('loudness-pill-lufs')).getByText('Good')).toBeInTheDocument()
    expect(within(screen.getByTestId('loudness-pill-peak')).getByText('So-so')).toBeInTheDocument()
    expect(
      within(screen.getByTestId('loudness-pill-range')).getByText('Out of range'),
    ).toBeInTheDocument()
  })

  it('draws each flagged grade in its own shape', () => {
    render(<Readout loudness={mixed} normalize={off} onShowHelp={vi.fn()} />)
    expect(screen.getByTestId('loudness-grade-mark-peak')).toHaveAttribute('data-shape', 'triangle')
    expect(screen.getByTestId('loudness-grade-mark-range')).toHaveAttribute('data-shape', 'square')
  })

  // A mark on every figure is a mark on none: the eye should land only on what needs it.
  it('draws no mark beside a good figure', () => {
    render(<Readout loudness={mixed} normalize={off} onShowHelp={vi.fn()} />)
    expect(screen.queryByTestId('loudness-grade-mark-lufs')).not.toBeInTheDocument()
    expect(screen.queryByTestId('loudness-grade-mark-balance')).not.toBeInTheDocument()
  })

  it('grades each figure on its own pill, so a warning peak is not lost among good ones', () => {
    render(<Readout loudness={mixed} normalize={off} onShowHelp={vi.fn()} />)
    expect(screen.getByTestId('loudness-pill-lufs')).toHaveAttribute('data-grade', 'good')
    expect(screen.getByTestId('loudness-pill-peak')).toHaveAttribute('data-grade', 'warn')
    expect(screen.getByTestId('loudness-pill-range')).toHaveAttribute('data-grade', 'bad')
  })

  it('tells a bad verdict by its square mark and its name in text', () => {
    render(<Readout loudness={mixed} normalize={off} onShowHelp={vi.fn()} />)
    expect(screen.getByTestId('loudness-grade-mark-range')).toHaveAttribute('data-shape', 'square')
    expect(
      within(screen.getByTestId('loudness-pill-range')).getByText('Out of range'),
    ).toBeInTheDocument()
  })
})

// The subhead above this table already says Loudness; a row under it labelled
// Loudness too read as the group naming itself (in Spanish, «Volumen» twice in a
// row). The integrated figure is named for what it is.
describe('LoudnessReadout integrated row', () => {
  it('labels the integrated figure as integrated, not with the subhead word', () => {
    render(<Readout loudness={loud} normalize={off} onShowHelp={vi.fn()} />)
    expect(
      within(screen.getByTestId('loudness-pill-lufs')).getByText('Integrated'),
    ).toBeInTheDocument()
  })
})

// Volume and true peak are what a DJ acts on; the rest is context. Seven equal rows made
// the reader look for the two that matter.
describe('LoudnessReadout two big figures', () => {
  const ids = (testid: string): (string | null)[] =>
    [...screen.getByTestId(testid).querySelectorAll('[data-testid^="loudness-pill-"]')].map((el) =>
      el.getAttribute('data-testid'),
    )

  it('leads with volume and peak and keeps the other five small', () => {
    render(<Readout loudness={loud} normalize={off} onShowHelp={vi.fn()} />)
    expect(ids('loudness-main')).toEqual(['loudness-pill-lufs', 'loudness-pill-peak'])
    expect(ids('loudness-rest')).toEqual([
      'loudness-pill-range',
      'loudness-pill-crest',
      'loudness-pill-balance',
      'loudness-pill-dc',
      'loudness-pill-noise',
    ])
  })

  it('puts the channel without signal among the small figures', () => {
    render(
      <Readout
        loudness={{ ...loud, channelBalanceDb: null, silentChannel: 'left' }}
        normalize={off}
        onShowHelp={vi.fn()}
      />,
    )
    expect(screen.getByTestId('loudness-rest')).toContainElement(
      screen.getByTestId('loudness-silent-channel'),
    )
  })

  // The disk cache is JSON, which writes -Infinity as null: a silent track reopened from it
  // must read as it did when it was measured, not as a peak that needs a look.
  it.each([
    ['just measured', -Infinity],
    ['read from the disk cache', null as unknown as number],
  ])('keeps both big figures for a silent track %s', (_, silent) => {
    render(
      <Readout
        loudness={{ ...loud, integratedLufs: silent, truePeakDb: silent, crestDb: null }}
        normalize={club}
        onShowHelp={vi.fn()}
      />,
    )
    expect(ids('loudness-main')).toEqual(['loudness-pill-lufs', 'loudness-pill-peak'])
    expect(screen.getByTestId('loudness-pill-lufs')).toHaveTextContent('-∞ LUFS')
    expect(screen.getByTestId('loudness-pill-peak')).toHaveTextContent('-∞ dBTP')
    // Nothing plays, so there is nothing to judge: not even the range, which reads 0.
    for (const id of ['lufs', 'peak', 'range'])
      expect(screen.getByTestId(`loudness-pill-${id}`)).not.toHaveAttribute('data-grade')
  })

  it('keeps both big figures, empty and unjudged, when the measurement failed', () => {
    render(<LoudnessReadout loudness={null} levels={null} normalize={club} onShowHelp={vi.fn()} />)
    for (const id of ['lufs', 'peak']) {
      const pill = screen.getByTestId(`loudness-pill-${id}`)
      expect(screen.getByTestId('loudness-main')).toContainElement(pill)
      expect(pill).toHaveTextContent('–')
      expect(pill).not.toHaveAttribute('data-grade')
    }
    expect(screen.getByTestId('loudness-failed')).toBeInTheDocument()
    expect(screen.queryByTestId('loudness-peak-note')).not.toBeInTheDocument()
  })
})

describe('LoudnessReadout peak over 0', () => {
  it('says in words what a peak over 0 can do', () => {
    render(<Readout loudness={{ ...loud, truePeakDb: 0.4 }} normalize={off} onShowHelp={vi.fn()} />)
    expect(screen.getByTestId('loudness-peak-note')).toHaveTextContent('Over 0, it can distort')
    expect(screen.getByTestId('loudness-grade-mark-peak')).toHaveAttribute('data-shape', 'square')
  })

  it('keeps the line, empty, for a peak at 0 or under, so the next track does not move', () => {
    render(<Readout loudness={{ ...loud, truePeakDb: 0 }} normalize={off} onShowHelp={vi.fn()} />)
    expect(screen.queryByTestId('loudness-peak-note')).not.toBeInTheDocument()
    expect(screen.getByTestId('loudness-peak-note-line')).toBeEmptyDOMElement()
  })
})

// jsdom has no layout, so the heights are held by the classes both draw with.
describe('LoudnessSkeleton', () => {
  const heights = (block: string): string[][] =>
    [...screen.getByTestId(block).children].map((cell) =>
      [...cell.children].flatMap(
        (line) => (line.getAttribute('class') ?? '').match(/\S*\bh-\S+/g) ?? [],
      ),
    )

  it('stands in the very frame the figures arrive in, so nothing moves when they land', () => {
    const frame = (ids: string[]): string[] =>
      ids.map((id) => screen.getByTestId(id).getAttribute('class') ?? '')
    const blocks = ['loudness-head', 'loudness-main', 'loudness-peak-note-line', 'loudness-rest']
    render(<Readout loudness={loud} normalize={club} onShowHelp={vi.fn()} />)
    const readout = frame(['loudness-readout', ...blocks])
    const lines = [heights('loudness-main'), heights('loudness-rest')]
    cleanup()
    render(<LoudnessSkeleton />)
    expect(frame(['loudness-skeleton', ...blocks])).toEqual(readout)
    expect([heights('loudness-main'), heights('loudness-rest')]).toEqual(lines)
  })
})

// The editor is as narrow as 206 px with the rail, a source and the results open, and figures
// that do not wrap run over each other there. jsdom cannot lay them out, so each width is
// checked against the widest text of the 8 languages, measured in the system font.
describe('LoudnessReadout at every editor width', () => {
  const WIDEST = { big: 147, small: 130, note: 179, head: 230 }

  // The value a class list gives a utility at a container width: the last rule that applies.
  function at(testid: string, width: number, utility: RegExp): number {
    let found: [number, number] = [-1, 0]
    for (const c of (screen.getByTestId(testid).getAttribute('class') ?? '').split(/\s+/)) {
      const [, rem, bare] = c.match(/^(?:@\[([\d.]+)rem\]:)?(.+)$/) ?? []
      const value = bare?.match(utility)?.[1]
      const from = rem ? Number(rem) * 16 : 0
      if (value && from <= width && from > found[0]) found = [from, Number(value)]
    }
    return found[1]
  }
  const columns = (testid: string, width: number): number =>
    at(testid, width, /^grid-cols-(\d+)$/) || 1

  it.each([206, 318, 320, 391, 392, 395, 404, 431, 432, 447, 548])(
    'holds every text whole at %i px',
    (width) => {
      render(
        <Readout loudness={{ ...loud, truePeakDb: 1 }} normalize={club} onShowHelp={vi.fn()} />,
      )
      const big = columns('loudness-main', width)
      const bigRoom = (width - 24 * (big - 1)) / big
      expect(bigRoom).toBeGreaterThanOrEqual(WIDEST.big)
      const noteLines = at('loudness-peak-note-line', width, /^h-(\d+)$/) / 4
      expect(Math.ceil(WIDEST.note / bigRoom)).toBeLessThanOrEqual(noteLines)
      const small = columns('loudness-rest', width)
      expect((width - 16 * (small - 1)) / small).toBeGreaterThanOrEqual(WIDEST.small)
      expect(
        small * at('loudness-rest', width, /^grid-rows-\[repeat\((\d+),/),
      ).toBeGreaterThanOrEqual(5)
      const headLines = at('loudness-head', width, /^h-(\d+)$/) === 9 ? 2 : 1
      expect(Math.ceil(WIDEST.head / width)).toBeLessThanOrEqual(headLines)
    },
  )

  it('sets the two big figures side by side as soon as both fit', () => {
    render(<Readout loudness={loud} normalize={club} onShowHelp={vi.fn()} />)
    expect(columns('loudness-main', 206)).toBe(1)
    expect(columns('loudness-main', 320)).toBe(2)
  })

  // Beside the volume, the words would accuse the wrong figure.
  it('keeps the words of a peak over 0 inside the peak, at any width', () => {
    render(<Readout loudness={{ ...loud, truePeakDb: 1 }} normalize={off} onShowHelp={vi.fn()} />)
    expect(screen.getByTestId('loudness-pill-peak')).toContainElement(
      screen.getByTestId('loudness-peak-note'),
    )
  })
})
