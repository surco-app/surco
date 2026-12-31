// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  SMART_ADDED_FIELD,
  SMART_DURATION_FIELD,
  SMART_FORMAT_FIELD,
  SMART_PLAYS_FIELD,
  type SmartList,
  type SmartListCounts,
} from '../../../shared/smartList'
import '../i18n'
import { SmartListModal } from './SmartListModal'

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

const VISIBLE = [
  'title',
  'artist',
  'grouping',
  'bpm',
  'key',
  'comment',
  'isrc',
  'rekordboxPlaylists',
]

function renderModal(
  over: {
    initial?: SmartList
    visibleFields?: string[]
    counts?: SmartListCounts
    nameRefused?: (name: string) => boolean
    nameTaken?: (name: string) => Promise<boolean>
    onSave?: () => Promise<void>
    datedPlays?: boolean
    playYears?: number[]
  } = {},
) {
  const onSave = vi.fn(over.onSave)
  const onClose = vi.fn()
  const onPreview = vi.fn()
  const onIncomplete = vi.fn()
  const { unmount } = render(
    <SmartListModal
      initial={over.initial}
      counts={over.counts ?? {}}
      visibleFields={over.visibleFields ?? VISIBLE}
      customFields={[]}
      datedPlays={over.datedPlays ?? false}
      playYears={over.playYears ?? []}
      nameRefused={over.nameRefused ?? (() => false)}
      nameTaken={over.nameTaken ?? (async () => false)}
      onPreview={onPreview}
      onIncomplete={onIncomplete}
      onSave={onSave}
      onClose={onClose}
    />,
  )
  return { onSave, onClose, onPreview, onIncomplete, unmount }
}

const optionsOf = (testid: string): string[] => {
  fireEvent.click(screen.getByTestId(testid))
  const values = within(screen.getByTestId(`${testid}-listbox`))
    .getAllByRole('option')
    .map((o) => (o.getAttribute('data-testid') ?? '').replace(`${testid}-option-`, ''))
  fireEvent.click(screen.getByTestId(`${testid}-backdrop`))
  return values
}

const pick = (testid: string, value: string): void => {
  fireEvent.click(screen.getByTestId(testid))
  fireEvent.click(screen.getByTestId(`${testid}-option-${value}`))
}

const type = (testid: string, value: string): void => {
  fireEvent.change(screen.getByTestId(testid), { target: { value } })
}

// Enter in a field submits the form inside the dialog; an event fired on the dialog itself
// never reaches it.
const submit = (): void => {
  const form = screen.getByTestId('smart-modal').querySelector('form')
  if (!form) throw new Error('the dialog has no form')
  fireEvent.submit(form)
}

const LIST: SmartList = {
  id: 'smart-1',
  name: 'Bases makina',
  match: 'any',
  rules: [
    { field: 'grouping', op: 'has', value: 'Bases' },
    { field: 'mood', op: 'is', value: 'Dark' },
  ],
  links: {},
}

describe('rules on the length and the format', () => {
  // 7 could be seven seconds: written 7:00, what the rule will match is plain before saving.
  it('writes a bare number of minutes as a length, on leaving the field and on saving', async () => {
    const { onSave } = renderModal()
    type('smart-name', 'Long')
    pick('smart-rule-0-field', SMART_DURATION_FIELD)
    expect(optionsOf('smart-rule-0-op')).toEqual(['gt', 'lt', 'between'])
    type('smart-rule-0-value', '7')
    fireEvent.blur(screen.getByTestId('smart-rule-0-value'))
    expect(screen.getByTestId('smart-rule-0-value')).toHaveValue('7:00')
    type('smart-rule-0-value', '8')
    submit()
    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith({
        name: 'Long',
        match: 'all',
        rules: [{ field: SMART_DURATION_FIELD, op: 'gt', value: '8:00' }],
      }),
    )
  })

  // The refusal goes once what was sent changes, and leaving a field changes nothing.
  it('keeps the refused save on screen when a field is left as it was', async () => {
    renderModal({ onSave: () => Promise.reject(new Error('disk')) })
    type('smart-name', 'Long')
    pick('smart-rule-0-field', SMART_DURATION_FIELD)
    type('smart-rule-0-value', '7:00')
    submit()
    await screen.findByTestId('smart-save-failed')
    fireEvent.blur(screen.getByTestId('smart-rule-0-value'))
    expect(screen.getByTestId('smart-save-failed')).toBeInTheDocument()
  })

  it('marks what is no length and does not save it', () => {
    renderModal()
    type('smart-name', 'Long')
    pick('smart-rule-0-field', SMART_DURATION_FIELD)
    type('smart-rule-0-value', '6:75')
    expect(screen.getByTestId('smart-rule-0-value')).toHaveAccessibleName('Not a length')
    expect(screen.getByTestId('smart-save')).toBeDisabled()
  })

  it('picks the format from a menu, and never carries a value to or from another field', async () => {
    const { onSave } = renderModal()
    type('smart-name', 'Lossless')
    pick('smart-rule-0-field', 'bpm')
    type('smart-rule-0-value', '128')
    pick('smart-rule-0-field', SMART_FORMAT_FIELD)
    expect(optionsOf('smart-rule-0-op')).toEqual(['is', 'isNot'])
    expect(screen.getByTestId('smart-rule-0-value')).toHaveTextContent('MP3')
    pick('smart-rule-0-value', 'AIFF')
    submit()
    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith({
        name: 'Lossless',
        match: 'all',
        rules: [{ field: SMART_FORMAT_FIELD, op: 'is', value: 'AIFF' }],
      }),
    )
    pick('smart-rule-0-field', 'artist')
    expect(screen.getByTestId('smart-rule-0-value')).toHaveValue('')
  })
})

describe('a rule on the day a track was added', () => {
  const withRule = () => {
    const rendered = renderModal()
    type('smart-name', 'New')
    pick('smart-rule-0-field', SMART_ADDED_FIELD)
    return rendered
  }

  it('starts on the last 30 days, ready to save, with the unit beside the number', async () => {
    const { onSave } = withRule()
    expect(optionsOf('smart-rule-0-op')).toEqual(['inLast', 'notInLast', 'since', 'before'])
    expect(screen.getByTestId('smart-rule-0-value')).toHaveValue('30')
    expect(screen.getByTestId('smart-rule-0-unit')).toHaveTextContent('days')
    type('smart-rule-0-value', '1')
    expect(screen.getByTestId('smart-rule-0-unit')).toHaveTextContent(/^day$/)
    fireEvent.click(screen.getByTestId('smart-save'))
    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith({
        name: 'New',
        match: 'all',
        rules: [{ field: SMART_ADDED_FIELD, op: 'inLast', value: '1' }],
      }),
    )
  })

  it('takes only digits as days', () => {
    withRule()
    type('smart-rule-0-value', '-9 0a')
    expect(screen.getByTestId('smart-rule-0-value')).toHaveValue('90')
  })

  // 30 is no date and a date is no number of days: kept, main would refuse the rule.
  it('changes to a date field for a fixed day, and never keeps a value of the other kind', () => {
    withRule()
    pick('smart-rule-0-op', 'notInLast')
    expect(screen.getByTestId('smart-rule-0-value')).toHaveValue('30')
    pick('smart-rule-0-op', 'since')
    const day = screen.getByTestId('smart-rule-0-value')
    expect(day).toHaveAttribute('type', 'date')
    expect(day).toHaveValue('')
    expect(screen.getByTestId('smart-save')).toBeDisabled()
    type('smart-rule-0-value', '2026-12-01')
    pick('smart-rule-0-op', 'before')
    expect(screen.getByTestId('smart-rule-0-value')).toHaveValue('2026-12-01')
    expect(screen.getByTestId('smart-save')).toBeEnabled()
    pick('smart-rule-0-op', 'inLast')
    expect(screen.getByTestId('smart-rule-0-value')).toHaveValue('30')
    pick('smart-rule-0-field', 'bpm')
    expect(screen.getByTestId('smart-rule-0-value')).toHaveValue('')
  })
})

describe('SmartListModal', () => {
  // A rule on a field the DJ programs cannot filter on could never be synced, and a field the
  // user hid from the form is one they do not tag, so neither is offered.
  it("offers only the form's visible fields without the excluded ones", () => {
    renderModal()
    expect(optionsOf('smart-rule-0-field')).toEqual([
      'title',
      'artist',
      'grouping',
      'bpm',
      'key',
      'rating',
      SMART_DURATION_FIELD,
      SMART_FORMAT_FIELD,
      SMART_PLAYS_FIELD,
      SMART_ADDED_FIELD,
    ])
    fireEvent.click(screen.getByTestId('smart-rule-0-field'))
    expect(screen.getByTestId('smart-rule-0-field-option-grouping')).toHaveTextContent('Grouping')
  })

  // "contains" means nothing on a BPM and "greater than" nothing on an artist: each kind of
  // field gets only the rules that can match it.
  it('changes the rule menu with the field class', () => {
    renderModal()
    pick('smart-rule-0-field', 'bpm')
    expect(optionsOf('smart-rule-0-op')).toEqual(['eq', 'gt', 'lt', 'between'])
    pick('smart-rule-0-field', 'grouping')
    expect(optionsOf('smart-rule-0-op')).toEqual(['has', 'hasNot', 'contains', 'notContains'])
  })

  // Hiding a field in the form must not break a list built on it: the rule keeps working, and
  // the field stays in its menu, dimmed, so the user sees what the rule is about.
  it('shows a hidden field already used as dimmed, not gone', () => {
    renderModal({ initial: LIST })
    expect(screen.getByTestId('smart-rule-1-field')).toHaveTextContent('Mood')
    fireEvent.click(screen.getByTestId('smart-rule-1-field'))
    expect(screen.getByTestId('smart-rule-1-field-option-mood')).toHaveAttribute(
      'aria-disabled',
      'true',
    )
    fireEvent.click(screen.getByTestId('smart-rule-1-field-backdrop'))
    expect(screen.getByTestId('smart-save')).toBeEnabled()
  })

  it('disables save without a name', () => {
    renderModal()
    type('smart-rule-0-value', 'Aladino')
    expect(screen.getByTestId('smart-save')).toBeDisabled()
    type('smart-name', 'Aladino')
    expect(screen.getByTestId('smart-save')).toBeEnabled()
  })

  it('marks a name a synced program would refuse and does not save it', async () => {
    const { onSave } = renderModal({ initial: LIST, nameRefused: (name) => name.includes('/') })
    const field = screen.getByTestId('smart-name')
    expect(field).not.toHaveAttribute('aria-invalid', 'true')
    type('smart-name', ' Bases / Makina ')
    expect(field).toHaveAttribute('aria-invalid', 'true')
    expect(field).toHaveAccessibleName('Name not accepted by a program you sync')
    expect(screen.getByTestId('smart-save')).toBeDisabled()
    submit()
    // The save answers after its name check, never within the submit itself.
    await act(async () => {})
    expect(onSave).not.toHaveBeenCalled()
    type('smart-name', 'Bases makina')
    expect(field).not.toHaveAttribute('aria-invalid', 'true')
    expect(screen.getByTestId('smart-save')).toBeEnabled()
  })

  // Engine DJ, Serato and VirtualDJ refuse a second playlist of a name in one folder.
  it('marks a name another playlist has where the list goes and does not save it', async () => {
    const nameTaken = vi.fn(async (name: string) => name === 'Warm' || name === 'Peak')
    const { onSave, onClose } = renderModal({ initial: LIST, nameTaken })
    const field = screen.getByTestId('smart-name')
    type('smart-name', ' Warm ')
    await waitFor(() => expect(field).toHaveAttribute('aria-invalid', 'true'))
    expect(field).toHaveAccessibleName('Name not accepted by a program you sync')
    expect(screen.getByTestId('smart-save')).toBeDisabled()
    type('smart-name', 'Bases makina')
    expect(field).not.toHaveAttribute('aria-invalid', 'true')
    type('smart-name', 'Warm')
    submit()
    await waitFor(() => expect(field).toHaveAttribute('aria-invalid', 'true'))
    expect(onSave).not.toHaveBeenCalled()
    expect(onClose).not.toHaveBeenCalled()
    // A name not asked about yet, saved before the DJ stops typing: the save asks itself.
    type('smart-name', 'Peak')
    expect(field).not.toHaveAttribute('aria-invalid', 'true')
    submit()
    await waitFor(() => expect(field).toHaveAttribute('aria-invalid', 'true'))
    expect(onSave).not.toHaveBeenCalled()
    expect(onClose).not.toHaveBeenCalled()
  })

  // The save waits for main to say the name is free, which reads every program's tree: a second
  // press meanwhile would save a second list of the same name, and a second playlist of it.
  it('saves the list once when Save is pressed again before the name check answers', async () => {
    const answers: ((taken: boolean) => void)[] = []
    const nameTaken = vi.fn(() => new Promise<boolean>((answer) => answers.push(answer)))
    const { onSave, onClose } = renderModal({ initial: LIST, nameTaken })
    fireEvent.click(screen.getByTestId('smart-save'))
    fireEvent.click(screen.getByTestId('smart-save'))
    await act(async () => {
      for (const answer of answers) answer(false)
    })
    expect(onSave).toHaveBeenCalledTimes(1)
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  // Closed before main answered, a save main could not write took the rules typed with it and
  // told the DJ nothing: the list just never showed.
  it('stays open with the rules typed and says so when the save is refused', async () => {
    let fail = true
    const { onSave, onClose } = renderModal({
      initial: LIST,
      counts: { rekordbox: 3 },
      onSave: async () => {
        if (fail) throw new Error('smart-lists.json unreadable')
      },
    })
    type('smart-name', 'Warm up')
    fireEvent.click(screen.getByTestId('smart-save'))
    expect(await screen.findByTestId('smart-save-failed')).toHaveTextContent(
      "Couldn't save the change. The lists are as they were",
    )
    expect(onClose).not.toHaveBeenCalled()
    expect(screen.getByTestId('smart-name')).toHaveValue('Warm up')
    expect(screen.queryByTestId('smart-count-rekordbox')).toBeNull()

    fail = false
    fireEvent.click(screen.getByTestId('smart-save'))
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1))
    expect(onSave).toHaveBeenCalledTimes(2)
  })

  // The refusal stood over the counts while the DJ changed what was refused, saying of the
  // new rules what was only true of the old.
  it.each([
    ['name', () => type('smart-name', 'Warm')],
    ['rules', () => fireEvent.click(screen.getByTestId('smart-match-all'))],
  ])('drops the refusal and shows the counts again once the %s change', async (_what, edit) => {
    renderModal({
      initial: LIST,
      counts: { rekordbox: 3 },
      onSave: async () => {
        throw new Error('smart-lists.json unreadable')
      },
    })
    fireEvent.click(screen.getByTestId('smart-save'))
    await screen.findByTestId('smart-save-failed')
    edit()
    expect(screen.queryByTestId('smart-save-failed')).toBeNull()
    expect(screen.getByTestId('smart-count-rekordbox')).toBeInTheDocument()
  })

  it('closes only once the save is done', async () => {
    let done = () => {}
    const { onClose } = renderModal({
      initial: LIST,
      onSave: () => new Promise<void>((resolve) => (done = resolve)),
    })
    fireEvent.click(screen.getByTestId('smart-save'))
    await act(async () => {})
    fireEvent.click(screen.getByTestId('smart-save'))
    expect(onClose).not.toHaveBeenCalled()
    await act(async () => done())
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  // Closed while main was saving, the list was saved all the same, and the close the save
  // made on ending shut whatever dialog the DJ had opened next, with what was typed in it.
  it('cannot be cancelled while the save is on its way, and can again once it is refused', async () => {
    let refuse = (_: Error) => {}
    const { onClose } = renderModal({
      initial: LIST,
      onSave: () => new Promise<void>((_, reject) => (refuse = reject)),
    })
    fireEvent.click(screen.getByTestId('smart-save'))
    await act(async () => {})
    expect(screen.getByTestId('smart-cancel')).toBeDisabled()
    fireEvent.click(screen.getByTestId('smart-backdrop'))
    expect(onClose).not.toHaveBeenCalled()

    await act(async () => refuse(new Error('unreadable')))
    expect(screen.getByTestId('smart-cancel')).toBeEnabled()
    fireEvent.click(screen.getByTestId('smart-cancel'))
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('holds its ✕ as it holds Cancel while the save is on its way', async () => {
    let refuse = (_: Error) => {}
    const { onClose } = renderModal({
      initial: LIST,
      onSave: () => new Promise<void>((_, reject) => (refuse = reject)),
    })
    fireEvent.click(screen.getByTestId('smart-save'))
    await act(async () => {})
    fireEvent.click(screen.getByTestId('smart-close'))
    expect(onClose).not.toHaveBeenCalled()

    await act(async () => refuse(new Error('unreadable')))
    fireEvent.click(screen.getByTestId('smart-close'))
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  // The name check waits behind the reads of every program's tree, seconds on a NAS: the DJ who
  // cancels meanwhile has changed their mind, and the list must not be saved behind their back.
  it('can be cancelled during the name check, and then saves nothing', async () => {
    let answer = (_: boolean) => {}
    const { onSave, onClose } = renderModal({
      initial: LIST,
      nameTaken: () => new Promise<boolean>((resolve) => (answer = resolve)),
    })
    fireEvent.click(screen.getByTestId('smart-save'))
    expect(screen.getByTestId('smart-cancel')).toBeEnabled()
    fireEvent.click(screen.getByTestId('smart-cancel'))
    expect(onClose).toHaveBeenCalledTimes(1)
    await act(async () => answer(false))
    expect(onSave).not.toHaveBeenCalled()
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('can be cancelled again once the name is found taken on saving', async () => {
    renderModal({ initial: LIST, nameTaken: async () => true })
    fireEvent.click(screen.getByTestId('smart-save'))
    await waitFor(() =>
      expect(screen.getByTestId('smart-name')).toHaveAttribute('aria-invalid', 'true'),
    )
    expect(screen.getByTestId('smart-cancel')).toBeEnabled()
  })

  it('does not close anything once it is gone when its save ends', async () => {
    let done = () => {}
    const { onClose, unmount } = renderModal({
      initial: LIST,
      onSave: () => new Promise<void>((resolve) => (done = resolve)),
    })
    fireEvent.click(screen.getByTestId('smart-save'))
    await act(async () => {})
    unmount()
    await act(async () => done())
    expect(onClose).not.toHaveBeenCalled()
  })

  it('saves on a second try once the name found taken is changed', async () => {
    const nameTaken = vi.fn(async (name: string) => name === 'Warm')
    const { onSave } = renderModal({ initial: LIST, nameTaken })
    type('smart-name', 'Warm')
    fireEvent.click(screen.getByTestId('smart-save'))
    await waitFor(() =>
      expect(screen.getByTestId('smart-name')).toHaveAttribute('aria-invalid', 'true'),
    )
    type('smart-name', 'Warm up')
    fireEvent.click(screen.getByTestId('smart-save'))
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1))
  })

  it('marks a number that is not one, and a range that ends below its start, and does not save', () => {
    renderModal({ initial: LIST })
    pick('smart-rule-0-field', 'bpm')
    pick('smart-rule-0-op', 'between')
    const from = screen.getByTestId('smart-rule-0-value')
    type('smart-rule-0-value', 'fast')
    type('smart-rule-0-value2', '120')
    expect(from).toHaveAttribute('aria-invalid', 'true')
    expect(from).toHaveAccessibleName('Not a number')
    expect(screen.getByTestId('smart-save')).toBeDisabled()
    type('smart-rule-0-value', '140')
    const to = screen.getByTestId('smart-rule-0-value2')
    expect(from).not.toHaveAttribute('aria-invalid', 'true')
    expect(to).toHaveAttribute('aria-invalid', 'true')
    expect(to).toHaveAccessibleName('Ends below where it starts')
    expect(screen.getByTestId('smart-save')).toBeDisabled()
    type('smart-rule-0-value2', '145')
    expect(to).not.toHaveAttribute('aria-invalid', 'true')
    expect(screen.getByTestId('smart-save')).toBeEnabled()
  })

  // Main refuses these, and a list without rules would pour the whole collection into every
  // program, so the button says no before the save would fail.
  it('disables save while a rule is incomplete or there is no rule', () => {
    renderModal()
    type('smart-name', 'Bases makina')
    expect(screen.getByTestId('smart-save')).toBeDisabled()
    pick('smart-rule-0-field', 'bpm')
    pick('smart-rule-0-op', 'between')
    type('smart-rule-0-value', '135')
    expect(screen.getByTestId('smart-save')).toBeDisabled()
    type('smart-rule-0-value2', '145')
    expect(screen.getByTestId('smart-save')).toBeEnabled()
    fireEvent.click(screen.getByTestId('smart-rule-0-remove'))
    expect(screen.getByTestId('smart-save')).toBeDisabled()
  })

  it('saves the rules as typed', async () => {
    const { onSave, onClose } = renderModal()
    type('smart-name', 'Bases makina')
    pick('smart-rule-0-field', 'grouping')
    type('smart-rule-0-value', 'Bases')
    fireEvent.click(screen.getByTestId('smart-add-rule'))
    pick('smart-rule-1-field', 'bpm')
    pick('smart-rule-1-op', 'between')
    type('smart-rule-1-value', '135')
    type('smart-rule-1-value2', '145')
    fireEvent.click(screen.getByTestId('smart-save'))
    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith({
        name: 'Bases makina',
        match: 'all',
        rules: [
          { field: 'grouping', op: 'has', value: 'Bases' },
          { field: 'bpm', op: 'between', value: '135', value2: '145' },
        ],
      }),
    )
    expect(onClose).toHaveBeenCalled()
  })

  // A second value left behind by "between" would ride along into a rule that has no use for it.
  it('saves the name without the spaces around it, as every program would store it', async () => {
    const { onSave } = renderModal({ initial: LIST })
    type('smart-name', '  Deep  ')
    fireEvent.click(screen.getByTestId('smart-save'))
    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ name: 'Deep' })),
    )
  })

  it('drops the second value when the rule stops being between', async () => {
    const { onSave } = renderModal()
    type('smart-name', 'Rápidas')
    pick('smart-rule-0-field', 'bpm')
    pick('smart-rule-0-op', 'between')
    type('smart-rule-0-value', '135')
    type('smart-rule-0-value2', '145')
    pick('smart-rule-0-op', 'gt')
    expect(screen.queryByTestId('smart-rule-0-value2')).toBeNull()
    fireEvent.click(screen.getByTestId('smart-save'))
    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith({
        name: 'Rápidas',
        match: 'all',
        rules: [{ field: 'bpm', op: 'gt', value: '135' }],
      }),
    )
  })

  it('opens an existing list ready to edit with Save', async () => {
    const { onSave } = renderModal({ initial: LIST })
    expect(screen.getByTestId('smart-name')).toHaveValue('Bases makina')
    expect(screen.getByTestId('smart-match-any')).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByTestId('smart-rule-0-field')).toHaveTextContent('Grouping')
    expect(screen.getByTestId('smart-rule-0-op')).toHaveTextContent('has')
    expect(screen.getByTestId('smart-rule-0-value')).toHaveValue('Bases')
    expect(screen.getByTestId('smart-save')).toHaveTextContent('Save')
    fireEvent.click(screen.getByTestId('smart-match-all'))
    fireEvent.click(screen.getByTestId('smart-save'))
    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith({
        name: 'Bases makina',
        match: 'all',
        rules: [
          { field: 'grouping', op: 'has', value: 'Bases' },
          { field: 'mood', op: 'is', value: 'Dark' },
        ],
      }),
    )
  })

  // A fixed width cut "does not contain" in German, French and Japanese. The rule menu keeps
  // room for every op of every field, so no op is cut and switching one never moves the value.
  it('keeps room in the rule menu for every op, whatever the field', () => {
    renderModal()
    const sizers = screen.getAllByTestId('smart-rule-0-op-sizer').map((s) => s.textContent)
    expect(sizers).toHaveLength(17)
    expect(sizers).toContain('does not contain')
    expect(sizers).toContain('greater than')
  })

  it('says Create on a new list', () => {
    renderModal()
    expect(screen.getByTestId('smart-save')).toHaveTextContent('Create')
  })

  // Main refuses to count incomplete rules, and asking on every keystroke would read every
  // collection once per letter, so the counts are asked once the typing settles.
  it('asks for the counts once the rules are complete and the typing settles', () => {
    vi.useFakeTimers()
    const { onPreview } = renderModal()
    type('smart-rule-0-value', 'Aladino')
    act(() => vi.advanceTimersByTime(299))
    expect(onPreview).not.toHaveBeenCalled()
    act(() => vi.advanceTimersByTime(1))
    expect(onPreview).toHaveBeenCalledTimes(1)
    expect(onPreview).toHaveBeenCalledWith({
      match: 'all',
      rules: [{ field: 'title', op: 'is', value: 'Aladino' }],
    })
    type('smart-rule-0-value', '')
    act(() => vi.advanceTimersByTime(300))
    expect(onPreview).toHaveBeenCalledTimes(1)
  })

  // Counts of rules the DJ has since broken would say what a list no longer matches; the
  // caller drops them at once, not 300 ms later.
  it('tells the caller as soon as the rules stop being complete', () => {
    const { onIncomplete } = renderModal()
    type('smart-rule-0-value', 'Aladino')
    onIncomplete.mockClear()
    type('smart-rule-0-value', '')
    expect(onIncomplete).toHaveBeenCalledTimes(1)
    type('smart-rule-0-value', ' ')
    expect(onIncomplete).toHaveBeenCalledTimes(1)
  })

  it('shows each program count with its name read out', () => {
    renderModal({ counts: { rekordbox: 47, traktor: 1 } })
    expect(screen.getByTestId('smart-count-rekordbox')).toHaveTextContent('47')
    expect(screen.getByTestId('smart-count-rekordbox')).toHaveAccessibleName('rekordbox, 47 tracks')
    expect(screen.getByTestId('smart-count-traktor')).toHaveAccessibleName('Traktor, 1 track')
    expect(screen.queryByTestId('smart-count-engine')).toBeNull()
  })

  // A number while the tags are still being read would undercount: the program shows it is
  // still reading, in the same place, until main sends the real count. Saving need not wait,
  // since the sync waits for the tags before it writes.
  it('shows a program still reading its tracks as pending, not as a number', () => {
    renderModal({ initial: LIST, counts: { rekordbox: null, traktor: 3 } })
    const pending = screen.getByTestId('smart-count-rekordbox')
    expect(pending).toHaveAccessibleName('rekordbox, reading tracks')
    expect(pending).not.toHaveTextContent(/\d/)
    expect(screen.getByTestId('smart-count-rekordbox-pending')).toBeInTheDocument()
    expect(screen.getByTestId('smart-count-traktor')).toHaveTextContent('3')
    expect(screen.getByTestId('smart-save')).toBeEnabled()
  })
})

// The plays are not a field of the form, so they are offered whatever Settings shows, by the
// name the order menu gives them.
describe('a rule on the plays', () => {
  it('offers them after the fields of the form, as a number', () => {
    const { onSave } = renderModal()
    expect(optionsOf('smart-rule-0-field').slice(-2)).toEqual([
      SMART_PLAYS_FIELD,
      SMART_ADDED_FIELD,
    ])
    pick('smart-rule-0-field', SMART_PLAYS_FIELD)
    expect(screen.getByTestId('smart-rule-0-field')).toHaveTextContent('Plays')
    expect(optionsOf('smart-rule-0-op')).toEqual(['eq', 'gt', 'lt', 'between'])
    pick('smart-rule-0-op', 'gt')
    type('smart-rule-0-value', '5')
    type('smart-name', 'Floor fillers')
    submit()
    return waitFor(() =>
      expect(onSave).toHaveBeenCalledWith({
        name: 'Floor fillers',
        match: 'all',
        rules: [{ field: SMART_PLAYS_FIELD, op: 'gt', value: '5' }],
      }),
    )
  })
})

// The stars are not a field of the form, so no setting could bring the rule out and nobody
// could pick it (Andrea, 27/12/2026).
describe('a rule on the rating', () => {
  it('is offered whatever fields the form shows, as a number', () => {
    renderModal({ visibleFields: ['title'] })
    expect(optionsOf('smart-rule-0-field')).toEqual([
      'title',
      'rating',
      SMART_DURATION_FIELD,
      SMART_FORMAT_FIELD,
      SMART_PLAYS_FIELD,
      SMART_ADDED_FIELD,
    ])
    pick('smart-rule-0-field', 'rating')
    expect(screen.getByTestId('smart-rule-0-field')).toHaveTextContent('Rating')
    expect(optionsOf('smart-rule-0-op')).toEqual(['eq', 'gt', 'lt', 'between'])
  })
})

describe('SmartListModal, the period of a plays rule', () => {
  const PERIOD = 'smart-rule-0-period'
  const RULE = { field: SMART_PLAYS_FIELD, op: 'gt', value: '5' } as const
  const DATED = { datedPlays: true, playYears: [2026, 2025] }
  const listOf = (rule: SmartList['rules'][number]): SmartList => ({
    id: 'smart-plays',
    name: 'Played',
    match: 'all',
    rules: [rule],
    links: {},
  })
  const savedRules = async (onSave: ReturnType<typeof vi.fn>) => {
    fireEvent.click(screen.getByTestId('smart-save'))
    await waitFor(() => expect(onSave).toHaveBeenCalled())
    return onSave.mock.calls[0][0].rules
  }

  it('asks for the period of a plays rule, with the years after a line', () => {
    renderModal({ ...DATED, initial: listOf(RULE) })
    expect(screen.getByTestId(PERIOD)).toHaveTextContent('All time')
    expect(screen.getByTestId(PERIOD)).toHaveAccessibleName('Period: All time')
    expect(optionsOf(PERIOD)).toEqual(['always', 'thisYear', 'lastYear', '2026', '2025'])
    fireEvent.click(screen.getByTestId(PERIOD))
    const line = screen.getByTestId(`${PERIOD}-separator`)
    expect(line.nextElementSibling).toBe(screen.getByTestId(`${PERIOD}-option-2026`))
  })

  it.each([
    ['always', RULE],
    ['thisYear', { ...RULE, period: 'thisYear' }],
    ['lastYear', { ...RULE, period: 'lastYear' }],
    ['2025', { ...RULE, period: 2025 }],
  ])('saves %s as a list would store it, always left unsaid', async (value, rule) => {
    const { onSave } = renderModal({ ...DATED, initial: listOf(RULE) })
    pick(PERIOD, value)
    expect(await savedRules(onSave)).toStrictEqual([rule])
  })

  it('adds and takes off periods with the menu open, and all time gives them all up', async () => {
    const { onSave } = renderModal({ ...DATED, initial: listOf({ ...RULE, period: 2025 }) })
    const option = (value: string) => screen.getByTestId(`${PERIOD}-option-${value}`)
    fireEvent.click(screen.getByTestId(PERIOD))
    fireEvent.click(option('2026'))
    expect(screen.getByTestId(PERIOD)).toHaveTextContent('2025-2026')
    fireEvent.click(option('thisYear'))
    fireEvent.click(option('2026'))
    expect(option('2025')).toHaveAttribute('aria-selected', 'true')
    expect(option('2026')).toHaveAttribute('aria-selected', 'false')
    expect(await savedRules(onSave)).toStrictEqual([{ ...RULE, period: ['thisYear', 2025] }])
    fireEvent.click(option('always'))
    expect(screen.getByTestId(PERIOD)).toHaveTextContent('All time')
    expect(option('always')).toHaveAttribute('aria-selected', 'true')
    expect(option('2025')).toHaveAttribute('aria-selected', 'false')
  })

  // Taken off the open menu, the row would go with the focus on it and could not be ticked again.
  it('keeps in the menu a saved year with no plays left once it is taken off', () => {
    renderModal({ playYears: [2026], initial: listOf({ ...RULE, period: [2026, 2023] }) })
    fireEvent.click(screen.getByTestId(PERIOD))
    fireEvent.click(screen.getByTestId(`${PERIOD}-option-2023`))
    expect(screen.getByTestId(`${PERIOD}-option-2023`)).toHaveAttribute('aria-selected', 'false')
    fireEvent.click(screen.getByTestId(`${PERIOD}-option-2023`))
    expect(screen.getByTestId(PERIOD)).toHaveTextContent('2 years')
  })

  it('says how many years are picked where they are not in a row', () => {
    const initial = listOf({ ...RULE, period: [2026, 2023] })
    renderModal({ ...DATED, initial })
    expect(screen.getByTestId(PERIOD)).toHaveTextContent('2 years')
    expect(optionsOf(PERIOD)).toEqual(['always', 'thisYear', 'lastYear', '2026', '2025', '2023'])
  })

  // Editing a list for another reason must not turn its year back into all time.
  it.each([[2023], ['lastYear'], [[2025, 2023]]] as const)(
    'keeps the stored period %j through an edit',
    async (stored) => {
      const period = stored as SmartList['rules'][number]['period']
      const { onSave } = renderModal({ ...DATED, initial: listOf({ ...RULE, period }) })
      type('smart-rule-0-value', '9')
      pick('smart-rule-0-op', 'between')
      type('smart-rule-0-value2', '20')
      expect(await savedRules(onSave)).toStrictEqual([
        { ...RULE, op: 'between', value: '9', value2: '20', period },
      ])
    },
  )

  it('has no period on another field, and drops the one it had when the field changes', async () => {
    const { onSave } = renderModal({ ...DATED, initial: listOf({ ...RULE, period: 2025 }) })
    pick('smart-rule-0-field', 'bpm')
    expect(screen.queryByTestId(PERIOD)).not.toBeInTheDocument()
    expect((await savedRules(onSave))[0]).not.toHaveProperty('period')
  })

  it('offers no period where no synced program dates its plays', () => {
    renderModal({ initial: listOf(RULE) })
    expect(screen.queryByTestId(PERIOD)).not.toBeInTheDocument()
  })

  // Engine DJ switched off, or a year with no plays left: the rule still says what it asks, and
  // the control stays put after going back to all time, or there would be no way back.
  it('keeps showing the period of a saved rule, in its place among the years', () => {
    renderModal({ playYears: [2026, 2022], initial: listOf({ ...RULE, period: 2023 }) })
    expect(screen.getByTestId(PERIOD)).toHaveTextContent('2023')
    expect(optionsOf(PERIOD)).toEqual(['always', 'thisYear', 'lastYear', '2026', '2023', '2022'])
    pick(PERIOD, 'always')
    expect(screen.getByTestId(PERIOD)).toHaveTextContent('All time')
  })

  // The period stays behind the rule only while the rule is on plays: coming back to them, with
  // no program to count a period, must not offer one that could then be saved.
  it('offers no period again once another field has dropped the saved one', () => {
    renderModal({ initial: listOf({ ...RULE, period: 2025 }) })
    pick('smart-rule-0-field', 'bpm')
    pick('smart-rule-0-field', SMART_PLAYS_FIELD)
    expect(screen.queryByTestId(PERIOD)).not.toBeInTheDocument()
  })

  it('counts again when the period changes', () => {
    vi.useFakeTimers()
    const { onPreview } = renderModal({ ...DATED, initial: listOf(RULE) })
    pick(PERIOD, 'lastYear')
    act(() => vi.advanceTimersByTime(300))
    expect(onPreview).toHaveBeenLastCalledWith({
      match: 'all',
      rules: [{ ...RULE, period: 'lastYear' }],
    })
  })
})
