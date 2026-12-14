// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { PlaylistSource } from '../../../../shared/types'
import i18n from '../../i18n'
import de from '../../i18n/locales/de.json'
import en from '../../i18n/locales/en.json'
import es from '../../i18n/locales/es.json'
import fr from '../../i18n/locales/fr.json'
import ja from '../../i18n/locales/ja.json'
import ptBR from '../../i18n/locales/pt-BR.json'
import type { LocalDraft, SyncedDraft } from '../../lib/settingsDraft'

// The tab asks which sources this machine has on mount, so the bridge has to exist
// before it renders.
;(window as unknown as { api: unknown }).api = {
  platform: 'darwin',
  checkForUpdates: () => Promise.resolve(),
  dj: djReads({
    rekordbox: { available: () => Promise.resolve(true) },
    engine: { available: () => Promise.resolve(true) },
    traktor: { available: () => Promise.resolve(true) },
    serato: { available: () => Promise.resolve(false) },
  }),
}

import { outputChannels } from '../../lib/audioOutput'
import { djReads } from '../../test/api'
import { GeneralTab } from './GeneralTab'

vi.mock('../../lib/audioOutput', async (original) => ({
  ...(await original<typeof import('../../lib/audioOutput')>()),
  outputChannels: vi.fn(() => new Promise<number>(() => {})),
}))

afterEach(cleanup)
afterEach(() => vi.unstubAllEnvs())

const synced = {
  theme: 'system',
  density: 'normal',
  language: 'system',
  hiddenSources: [],
} as unknown as SyncedDraft
const local = { betaUpdates: false, autoUpdates: true } as unknown as LocalDraft

function renderTab(
  over: Partial<LocalDraft> = {},
  hiddenSources: PlaylistSource[] = [],
  patch = vi.fn(),
) {
  const patchLocal = vi.fn()
  render(
    <GeneralTab
      synced={{ ...synced, hiddenSources }}
      patch={patch}
      local={{ ...local, ...over }}
      patchLocal={patchLocal}
      onPreviewTheme={vi.fn()}
    />,
  )
  return patchLocal
}

it('names the theme choices after their label, so VoiceOver says what Dark is the dark of', () => {
  renderTab()
  expect(screen.getByRole('group', { name: i18n.t('settings.theme') })).toContainElement(
    screen.getByTestId('settings-theme-dark'),
  )
})

// The segmented controls draw no border or padding, so each is 32px; a taller language menu
// would change the column of controls' height for no reason.
it('makes the language menu as tall as the segmented controls above it', () => {
  renderTab()
  const menu = screen.getByTestId('settings-language')
  expect(menu.style.height).toBe('')
  expect(menu).toHaveClass('h-8')
})

it('offers the language as one menu with each language in its own words, so the row stays one line however many languages come', () => {
  renderTab()
  const trigger = screen.getByTestId('settings-language')
  expect(trigger.getAttribute('aria-label')).toContain(i18n.t('settings.language'))
  fireEvent.click(trigger)
  const options = within(screen.getByTestId('settings-language-listbox')).getAllByRole('option')
  expect(options.map((o) => o.textContent)).toEqual([
    i18n.t('settings.languages.system'),
    'English',
    'Español',
    'Deutsch',
    'Français',
    'Português',
    '日本語',
    'Català',
    'Italiano',
  ])
})

it('persists a selected Japanese UI language through the settings patch', () => {
  const patch = vi.fn()
  renderTab({}, [], patch)

  fireEvent.click(screen.getByTestId('settings-language'))
  fireEvent.click(screen.getByTestId('settings-language-option-ja'))

  expect(patch).toHaveBeenCalledWith('language', 'ja')
})

// Compact exists for the user who wants more tracks on screen; everyone else must keep
// today's layout, so the choice is opt-in and sits beside the theme as a named group.
it('offers a Compact density beside the theme, off unless chosen', () => {
  const patch = vi.fn()
  renderTab({}, [], patch)

  expect(screen.getByRole('group', { name: i18n.t('settings.density') })).toContainElement(
    screen.getByTestId('settings-density-compact'),
  )
  expect(screen.getByTestId('settings-density-normal')).toHaveAttribute('aria-pressed', 'true')

  fireEvent.click(screen.getByTestId('settings-density-compact'))

  expect(patch).toHaveBeenCalledWith('density', 'compact')
})

// Added after a run of regressions that reached users straight from a release: the
// tester who finds them needs the builds before everyone else does, and the rest of the
// users need to never see one by accident.
describe('GeneralTab beta channel', () => {
  // Both states, not just the default: asserting only the unchecked one passes just as
  // happily against a box hard-wired to false, which is a checkbox that can never show
  // what the machine is actually set to.
  it('shows the channel this machine is on', () => {
    renderTab()
    expect(screen.getByTestId('settings-beta-updates')).not.toBeChecked()
    cleanup()

    renderTab({ betaUpdates: true })
    expect(screen.getByTestId('settings-beta-updates')).toBeChecked()
  })

  // Reported from a screenshot: dropped in as a bare checkbox, it sat right under the
  // settings-folder hint and read as an option OF that folder. It is about updates, so
  // it needs its own titled section — the same shape every other block on this tab has.
  it('sits in its own section, not under the settings folder', () => {
    renderTab()

    const section = screen.getByTestId('settings-beta-updates').closest('section')
    expect(section).not.toBeNull()
    expect(section?.textContent).toContain(i18n.t('settings.updates'))
    expect(section?.textContent).not.toContain(i18n.t('settings.configDirHint'))
  })

  it('stages the channel switch', () => {
    const patchLocal = renderTab()

    fireEvent.click(screen.getByTestId('settings-beta-updates'))

    expect(patchLocal).toHaveBeenCalledWith('betaUpdates', true)
  })

  // A beta is not the same bargain as a stable build, and the checkbox alone does not
  // say so: the hint has to warn that these carry bugs and that the switch takes effect
  // on the next launch, or the user reads it as a plain "get updates sooner".
  it('says what taking betas means', () => {
    renderTab()

    const hint = screen.getByText(i18n.t('settings.betaUpdatesHint'))
    expect(hint.textContent).toMatch(/bugs|errores/i)
  })

  // A Store copy updates through the Store, which only ever ships stable builds. The box
  // stays where it is, greyed out and saying why, instead of vanishing from the tab; and
  // a user who comes from the installer with betas on still sees that it is on.
  it('stays visible but locked in a copy from the Microsoft Store', () => {
    const api = window.api as unknown as { storeBuild?: boolean }
    api.storeBuild = true
    try {
      renderTab({ betaUpdates: true })

      const box = screen.getByTestId('settings-beta-updates')
      expect(box).toBeDisabled()
      expect(box).toBeChecked()
      expect(screen.getByText(i18n.t('settings.betaUpdatesStoreHint'))).toBeInTheDocument()
    } finally {
      api.storeBuild = false
    }
  })

  it('stays open in the installer from the web', () => {
    renderTab()

    expect(screen.getByTestId('settings-beta-updates')).toBeEnabled()
  })
})

// Asked for by users who want to stay on the version they have for now.
describe('GeneralTab automatic updates', () => {
  it('shows whether this machine updates on its own', () => {
    renderTab()
    expect(screen.getByTestId('settings-auto-updates')).toBeChecked()
    cleanup()

    renderTab({ autoUpdates: false })
    expect(screen.getByTestId('settings-auto-updates')).not.toBeChecked()
  })

  it('stages the switch', () => {
    const patchLocal = renderTab()

    fireEvent.click(screen.getByTestId('settings-auto-updates'))

    expect(patchLocal).toHaveBeenCalledWith('autoUpdates', false)
  })

  // Turning it off does not lock the user out of updating; the hint has to name the
  // check that still does it, or the box reads as a one-way door.
  it('says how to update by hand once it is off', () => {
    renderTab()

    const hint = screen.getByText(i18n.t('settings.autoUpdatesHint'))
    expect(hint.textContent).toContain('Check for Updates')
  })

  // Someone staying on a version has to find the way to update where the switch lives,
  // not only in a menu; it must run the same check the menu item does.
  it('checks for updates from the button', () => {
    const check = vi.spyOn(window.api, 'checkForUpdates')
    renderTab({ autoUpdates: false })

    fireEvent.click(screen.getByTestId('settings-check-updates'))

    expect(check).toHaveBeenCalledTimes(1)
    check.mockRestore()
  })

  // The Store updates its copies itself; Surco cannot stop it, so the box must not pretend to.
  it('stays visible but locked in a copy from the Microsoft Store', () => {
    const api = window.api as unknown as { storeBuild?: boolean }
    api.storeBuild = true
    try {
      renderTab()

      expect(screen.getByTestId('settings-auto-updates')).toBeDisabled()
      expect(screen.getByTestId('settings-check-updates')).toBeDisabled()
      expect(screen.getByText(i18n.t('settings.autoUpdatesStoreHint'))).toBeInTheDocument()
    } finally {
      api.storeBuild = false
    }
  })
})

describe('GeneralTab sources', () => {
  function renderSources(
    {
      platform,
      rekordbox,
      engine = true,
      traktor = true,
      serato = false,
    }: {
      platform: string
      rekordbox: boolean
      engine?: boolean
      traktor?: boolean
      serato?: boolean
    },
    hiddenSources: PlaylistSource[] = [],
  ) {
    Object.assign((window as unknown as { api: object }).api, {
      platform,
      dj: djReads({
        rekordbox: { available: () => Promise.resolve(rekordbox) },
        engine: { available: () => Promise.resolve(engine) },
        traktor: { available: () => Promise.resolve(traktor) },
        serato: { available: () => Promise.resolve(serato) },
      }),
    })
    const patch = vi.fn<(key: 'hiddenSources', value: PlaylistSource[]) => void>()
    render(
      <GeneralTab
        synced={{ ...synced, hiddenSources }}
        patch={patch as never}
        local={local}
        patchLocal={vi.fn()}
        onPreviewTheme={vi.fn()}
      />,
    )
    return patch
  }

  it('shows one switch per source, on unless the source is hidden', async () => {
    renderSources({ platform: 'darwin', rekordbox: true }, ['rekordbox'])
    await waitFor(() => expect(screen.getByTestId('settings-source-rekordbox')).toBeEnabled())
    expect(screen.getByTestId('settings-source-appleMusic')).toBeChecked()
    expect(screen.getByTestId('settings-source-rekordbox')).not.toBeChecked()
  })

  it('hides a source when its switch is turned off and shows it again when turned on', async () => {
    const patch = renderSources({ platform: 'darwin', rekordbox: true }, ['rekordbox'])
    await waitFor(() => expect(screen.getByTestId('settings-source-rekordbox')).toBeEnabled())
    fireEvent.click(screen.getByTestId('settings-source-appleMusic'))
    fireEvent.click(screen.getByTestId('settings-source-rekordbox'))
    expect(patch.mock.calls).toEqual([
      ['hiddenSources', ['rekordbox', 'appleMusic']],
      ['hiddenSources', []],
    ])
  })

  it('keeps the Apple Music switch in view on Windows, disabled and saying why', async () => {
    renderSources({ platform: 'win32', rekordbox: true })
    await waitFor(() => expect(screen.getByTestId('settings-source-rekordbox')).toBeEnabled())
    expect(screen.getByTestId('settings-source-appleMusic')).toBeDisabled()
    expect(screen.getByText(i18n.t('settings.sourceAppleMusicUnavailable'))).toBeInTheDocument()
  })

  it('keeps the rekordbox switch in view without a collection, disabled and saying why', async () => {
    renderSources({ platform: 'darwin', rekordbox: false })
    await waitFor(() =>
      expect(screen.getByText(i18n.t('settings.sourceRekordboxUnavailable'))).toBeInTheDocument(),
    )
    expect(screen.getByTestId('settings-source-rekordbox')).toBeDisabled()
    expect(screen.getByTestId('settings-source-appleMusic')).toBeEnabled()
  })

  it('lets Engine DJ be hidden on a machine that has its library', async () => {
    const patch = renderSources({ platform: 'win32', rekordbox: false })
    const engine = screen.getByTestId('settings-source-engine')
    await waitFor(() => expect(engine).toBeEnabled())
    expect(engine).toBeChecked()
    fireEvent.click(engine)
    expect(patch).toHaveBeenCalledWith('hiddenSources', ['engine'])
  })

  it('keeps the Engine DJ switch in view without a library, disabled and saying why, as the rail leaves the source out there', async () => {
    renderSources({ platform: 'darwin', rekordbox: true, engine: false })
    await waitFor(() =>
      expect(screen.getByText(i18n.t('settings.sourceEngineUnavailable'))).toBeInTheDocument(),
    )
    expect(screen.getByTestId('settings-source-engine')).toBeDisabled()
    expect(screen.getByTestId('settings-source-rekordbox')).toBeEnabled()
  })

  it('lists Engine DJ in a release build too, now that its source is tested against Engine DJ and offered to every user', async () => {
    vi.stubEnv('DEV', false)
    renderSources({ platform: 'darwin', rekordbox: true })
    await waitFor(() => expect(screen.getByTestId('settings-source-rekordbox')).toBeEnabled())
    expect(screen.getByTestId('settings-source-engine')).toBeChecked()
  })

  it('lets Traktor be hidden on a machine where Traktor is installed', async () => {
    const patch = renderSources({ platform: 'darwin', rekordbox: true })
    const traktor = screen.getByTestId('settings-source-traktor')
    await waitFor(() => expect(traktor).toBeEnabled())
    expect(traktor).toBeChecked()
    fireEvent.click(traktor)
    expect(patch).toHaveBeenCalledWith('hiddenSources', ['traktor'])
  })

  it('keeps the Traktor switch in view without Traktor, disabled and saying why, as the rail leaves the source out there', async () => {
    renderSources({ platform: 'darwin', rekordbox: true, traktor: false })
    await waitFor(() =>
      expect(screen.getByText(i18n.t('settings.sourceTraktorUnavailable'))).toBeInTheDocument(),
    )
    expect(screen.getByTestId('settings-source-traktor')).toBeDisabled()
  })

  it('keeps the Serato switch in view without a Serato library, disabled and saying why, as the rail leaves the source out there', async () => {
    renderSources({ platform: 'darwin', rekordbox: true, serato: false })
    await waitFor(() =>
      expect(screen.getByText(i18n.t('settings.sourceSeratoUnavailable'))).toBeInTheDocument(),
    )
    expect(screen.getByTestId('settings-source-serato')).toBeDisabled()
  })

  it('says why a source is off on its own row, so the list keeps one line per program instead of a hint pushing the next switch down', async () => {
    renderSources({ platform: 'darwin', rekordbox: true, serato: false })
    await waitFor(() => expect(screen.getByTestId('settings-source-serato')).toBeDisabled())
    expect(screen.getByTestId('settings-source-serato').closest('label')).toHaveTextContent(
      i18n.t('settings.sourceSeratoUnavailable'),
    )
  })

  it('leaves a library that is not on this machine unticked, since a ticked box says the sidebar shows it and it cannot', async () => {
    renderSources({ platform: 'darwin', rekordbox: true, serato: false })
    await screen.findByText(i18n.t('settings.sourceSeratoUnavailable'))
    expect(screen.getByTestId('settings-source-serato')).toBeDisabled()
    expect(screen.getByTestId('settings-source-serato')).not.toBeChecked()
  })

  it('lets Serato be hidden on a machine that has a Serato library', async () => {
    renderSources({ platform: 'darwin', rekordbox: true, serato: true })
    await waitFor(() => expect(screen.getByTestId('settings-source-serato')).toBeEnabled())
    expect(screen.queryByText(i18n.t('settings.sourceSeratoUnavailable'))).not.toBeInTheDocument()
  })

  it('has a VirtualDJ switch on Windows too, where Surco offers VirtualDJ in beta', async () => {
    renderSources({ platform: 'win32', rekordbox: true })
    await waitFor(() => expect(screen.getByTestId('settings-source-rekordbox')).toBeEnabled())
    expect(screen.getByTestId('settings-source-serato')).toBeInTheDocument()
    expect(screen.getByTestId('settings-source-virtualdj')).toBeInTheDocument()
  })

  it('lists the sources in the order the rail draws them', async () => {
    renderSources({ platform: 'darwin', rekordbox: true })
    await waitFor(() => expect(screen.getByTestId('settings-source-rekordbox')).toBeEnabled())
    expect(screen.getAllByTestId(/^settings-source-/).map((el) => el.dataset.testid)).toEqual([
      'settings-source-appleMusic',
      'settings-source-rekordbox',
      'settings-source-engine',
      'settings-source-traktor',
      'settings-source-serato',
      'settings-source-virtualdj',
    ])
  })

  it('names every source by its program, so no switch shows a raw translation key', async () => {
    renderSources({ platform: 'darwin', rekordbox: true })
    await waitFor(() => expect(screen.getByTestId('settings-source-rekordbox')).toBeEnabled())
    const labels = screen
      .getAllByTestId(/^settings-source-/)
      .map((el) => el.closest('label')?.textContent ?? '')
    expect(labels.filter((text) => text.includes('settings.source.'))).toEqual([])
    expect(screen.getByTestId('settings-source-serato').closest('label')).toHaveTextContent(
      'Serato',
    )
  })

  it.each([
    ['en', en],
    ['es', es],
    ['de', de],
    ['fr', fr],
    ['pt-BR', ptBR],
    ['ja', ja],
  ])(
    'titles the source switches in %s apart from the Sources tab of search catalogs, so two different settings never share a name',
    (_lng, catalog) => {
      expect(catalog.settings.sourcesTitle).not.toBe(catalog.settings.tabs.search)
      expect(catalog.settings.sourcesHint).not.toContain(catalog.settings.tabs.search.toLowerCase())
    },
  )

  it('says that hiding a source leaves its sync alone', async () => {
    renderSources({ platform: 'darwin', rekordbox: true })
    expect(screen.getByTestId('settings-sources-hint')).toHaveTextContent(
      i18n.t('settings.sourcesHint'),
    )
  })
})

function fakeOutputs(list: { deviceId: string; label: string; groupId?: string }[]): void {
  const media = Object.assign(new EventTarget(), {
    enumerateDevices: () =>
      Promise.resolve(list.map((d) => ({ ...d, kind: 'audiooutput' as const }))),
  })
  Object.defineProperty(navigator, 'mediaDevices', { value: media, configurable: true })
}

const OUTPUTS = [
  { deviceId: 'default', label: 'Default - MacBook Speakers (built-in)' },
  { deviceId: 'spk', label: 'MacBook Speakers (built-in)' },
  { deviceId: 'ddj', label: 'DDJ-FLX4 (08e4:0150)' },
]

describe('menus of the first section', () => {
  afterEach(() => Reflect.deleteProperty(navigator, 'mediaDevices'))

  it.each(['settings-language', 'settings-audio-output'])(
    'open %s outside the scrolling panel, so a short window does not cut its last options',
    async (testid) => {
      fakeOutputs(OUTPUTS)
      renderTab()
      const trigger = screen.getByTestId(testid)
      fireEvent.click(trigger)
      const listbox = await screen.findByTestId(`${testid}-listbox`)
      expect(trigger.closest('[data-testid="settings-section"]')?.contains(listbox)).toBe(false)
    },
  )
})

describe('audio output field', () => {
  afterEach(() => Reflect.deleteProperty(navigator, 'mediaDevices'))

  it('lists the system default and the connected devices by their cleaned names, without the pseudo default', async () => {
    fakeOutputs(OUTPUTS)
    renderTab()
    fireEvent.click(screen.getByTestId('settings-audio-output'))
    await waitFor(() =>
      expect(
        within(screen.getByTestId('settings-audio-output-listbox')).getAllByRole('option'),
      ).toHaveLength(3),
    )
    const options = within(screen.getByTestId('settings-audio-output-listbox')).getAllByRole(
      'option',
    )
    expect(options.map((o) => o.textContent)).toEqual([
      i18n.t('settings.audioOutputSystem'),
      'MacBook Speakers',
      'DDJ-FLX4',
    ])
  })

  it('stages the chosen device with its cleaned name so a later unplug can still show it', async () => {
    fakeOutputs(OUTPUTS)
    const patchLocal = renderTab()
    fireEvent.click(screen.getByTestId('settings-audio-output'))
    await waitFor(() =>
      expect(screen.getByTestId('settings-audio-output-option-ddj')).toBeInTheDocument(),
    )
    fireEvent.click(screen.getByTestId('settings-audio-output-option-ddj'))
    expect(patchLocal).toHaveBeenCalledWith('audioOutput', { id: 'ddj', label: 'DDJ-FLX4' })
  })

  it('stages null for the system default so the choice is forgotten', async () => {
    fakeOutputs(OUTPUTS)
    const patchLocal = renderTab({ audioOutput: { id: 'ddj', label: 'DDJ-FLX4' } })
    fireEvent.click(screen.getByTestId('settings-audio-output'))
    fireEvent.click(screen.getByTestId('settings-audio-output-option-'))
    expect(patchLocal).toHaveBeenCalledWith('audioOutput', null)
  })

  it('draws no icon in the trigger for a connected device', async () => {
    fakeOutputs(OUTPUTS)
    renderTab({ audioOutput: { id: 'ddj', label: 'DDJ-FLX4' } })
    await waitFor(() =>
      expect(screen.getByTestId('settings-audio-output')).toHaveTextContent('DDJ-FLX4'),
    )
    expect(screen.getByTestId('settings-audio-output').querySelectorAll('svg')).toHaveLength(1)
  })

  it('never draws the unplugged icon for a connected saved device, not even before the list loads', async () => {
    fakeOutputs(OUTPUTS)
    renderTab({ audioOutput: { id: 'ddj', label: 'DDJ-FLX4' } })
    const trigger = screen.getByTestId('settings-audio-output')
    expect(trigger).toHaveTextContent('DDJ-FLX4')
    expect(trigger.querySelectorAll('svg')).toHaveLength(1)
    await act(async () => {})
    expect(trigger.querySelectorAll('svg')).toHaveLength(1)
  })

  it('keeps showing a saved device that is unplugged, saying it is not connected', async () => {
    fakeOutputs(OUTPUTS)
    renderTab({ audioOutput: { id: 'gone', label: 'Old Speakers' } })
    const trigger = screen.getByTestId('settings-audio-output')
    await waitFor(() => expect(trigger.querySelectorAll('svg')).toHaveLength(2))
    expect(trigger).toHaveTextContent('Old Speakers')
    fireEvent.click(trigger)
    const away = screen.getByTestId('settings-audio-output-option-gone')
    expect(away).toHaveTextContent(i18n.t('settings.audioOutputAway'))
  })
})

describe('headphones field', () => {
  afterEach(() => {
    Reflect.deleteProperty(navigator, 'mediaDevices')
    vi.mocked(outputChannels).mockReset()
    vi.mocked(outputChannels).mockImplementation(() => new Promise<number>(() => {}))
  })

  const optionValues = (testid: string) =>
    within(screen.getByTestId(`${testid}-listbox`))
      .getAllByRole('option')
      .map((o) => o.textContent)

  it('offers none, the two routings, then every connected device, in that order', async () => {
    fakeOutputs(OUTPUTS)
    renderTab()
    fireEvent.click(screen.getByTestId('settings-headphones'))
    await waitFor(() =>
      expect(screen.getByTestId('settings-headphones-option-device:ddj')).toBeInTheDocument(),
    )
    expect(optionValues('settings-headphones')).toEqual([
      i18n.t('settings.headphonesNone'),
      i18n.t('settings.headphonesChannels'),
      i18n.t('settings.headphonesSplit'),
      `MacBook Speakers${i18n.t('settings.headphonesIsRoom')}`,
      'DDJ-FLX4',
    ])
  })

  it('shows a saved headphones device by its name from the first frame, before the devices are listed', () => {
    fakeOutputs(OUTPUTS)
    renderTab({ headphones: { kind: 'device', id: 'ddj', label: 'DDJ-FLX4' } })
    const trigger = screen.getByTestId('settings-headphones')
    expect(trigger).toHaveTextContent('DDJ-FLX4')
    expect(trigger.querySelectorAll('svg')).toHaveLength(1)
  })

  it('leaves out the device the room plays through, since it cannot be both', async () => {
    fakeOutputs(OUTPUTS)
    renderTab({ audioOutput: { id: 'ddj', label: 'DDJ-FLX4' } })
    fireEvent.click(screen.getByTestId('settings-headphones'))
    await waitFor(() =>
      expect(screen.getByTestId('settings-headphones-option-device:spk')).toBeInTheDocument(),
    )
    expect(screen.queryByTestId('settings-headphones-option-device:ddj')).toBeNull()
  })

  it('lists every device when the room plays through the system output, as a DJ may use one for the headphones', async () => {
    fakeOutputs(OUTPUTS)
    renderTab({ audioOutput: null })
    fireEvent.click(screen.getByTestId('settings-headphones'))
    await waitFor(() =>
      expect(screen.getByTestId('settings-headphones-option-device:spk')).toBeInTheDocument(),
    )
    expect(screen.getByTestId('settings-headphones-option-device:ddj')).toBeInTheDocument()
  })

  it.each([
    ['settings-headphones-option-', null],
    ['settings-headphones-option-channels', { kind: 'channels' }],
    ['settings-headphones-option-split', { kind: 'split' }],
    ['settings-headphones-option-device:ddj', { kind: 'device', id: 'ddj', label: 'DDJ-FLX4' }],
  ])('stages %s so the choice is saved with the other machine settings', async (testid, staged) => {
    fakeOutputs(OUTPUTS)
    const patchLocal = renderTab({ headphones: { kind: 'split' } })
    fireEvent.click(screen.getByTestId('settings-headphones'))
    await waitFor(() => expect(screen.getByTestId(testid)).toBeInTheDocument())
    fireEvent.click(screen.getByTestId(testid))
    expect(patchLocal).toHaveBeenCalledWith('headphones', staged)
  })

  it('keeps channels 3 and 4 enabled while the probe has not answered', async () => {
    fakeOutputs(OUTPUTS)
    renderTab()
    fireEvent.click(screen.getByTestId('settings-headphones'))
    expect(screen.getByTestId('settings-headphones-option-channels')).not.toHaveAttribute(
      'aria-disabled',
      'true',
    )
  })

  it('dims channels 3 and 4 when the room output has fewer than four', async () => {
    fakeOutputs(OUTPUTS)
    vi.mocked(outputChannels).mockResolvedValue(2)
    renderTab({ audioOutput: { id: 'spk', label: 'MacBook Speakers' } })
    fireEvent.click(screen.getByTestId('settings-headphones'))
    await waitFor(() =>
      expect(screen.getByTestId('settings-headphones-option-channels')).toHaveAttribute(
        'aria-disabled',
        'true',
      ),
    )
    expect(outputChannels).toHaveBeenCalledWith('spk')
  })

  it('probes the system output when the saved room device is unplugged, as the room plays there', async () => {
    fakeOutputs(OUTPUTS)
    renderTab({ audioOutput: { id: 'gone', label: 'Old Speakers' } })
    await waitFor(() => expect(outputChannels).toHaveBeenLastCalledWith(''))
  })

  it('probes again when the devices change, as an interface may have been plugged in', async () => {
    fakeOutputs(OUTPUTS)
    renderTab({ audioOutput: null })
    await waitFor(() => expect(outputChannels).toHaveBeenCalled())
    const before = vi.mocked(outputChannels).mock.calls.length
    await act(async () => {
      navigator.mediaDevices.dispatchEvent(new Event('devicechange'))
    })
    await waitFor(() => expect(vi.mocked(outputChannels).mock.calls.length).toBeGreaterThan(before))
  })

  it('probes the system output when none is chosen, and keeps channels enabled with four or more', async () => {
    fakeOutputs(OUTPUTS)
    vi.mocked(outputChannels).mockResolvedValue(4)
    renderTab({ audioOutput: null })
    fireEvent.click(screen.getByTestId('settings-headphones'))
    await waitFor(() => expect(outputChannels).toHaveBeenCalledWith(''))
    await act(async () => {})
    expect(screen.getByTestId('settings-headphones-option-channels')).not.toHaveAttribute(
      'aria-disabled',
      'true',
    )
  })

  it('keeps channels 3 and 4 chosen and shown when the output cannot play them', async () => {
    fakeOutputs(OUTPUTS)
    vi.mocked(outputChannels).mockResolvedValue(2)
    renderTab({ headphones: { kind: 'channels' } })
    await act(async () => {})
    expect(screen.getByTestId('settings-headphones')).toHaveTextContent(
      i18n.t('settings.headphonesChannels'),
    )
  })

  it('keeps showing a saved device that is unplugged, saying it is not connected', async () => {
    fakeOutputs(OUTPUTS)
    renderTab({ headphones: { kind: 'device', id: 'gone', label: 'Old Cans' } })
    const trigger = screen.getByTestId('settings-headphones')
    await waitFor(() => expect(trigger.querySelectorAll('svg')).toHaveLength(2))
    expect(trigger).toHaveTextContent('Old Cans')
    fireEvent.click(trigger)
    expect(screen.getByTestId('settings-headphones-option-device:gone')).toHaveTextContent(
      i18n.t('settings.audioOutputAway'),
    )
  })

  it('keeps headphones on the room device chosen and named, saying it is the room output, since they would play the cue there', async () => {
    fakeOutputs(OUTPUTS)
    renderTab({
      audioOutput: { id: 'ddj', label: 'DDJ-FLX4' },
      headphones: { kind: 'device', id: 'ddj', label: 'DDJ-FLX4' },
    })
    const trigger = screen.getByTestId('settings-headphones')
    await waitFor(() => expect(trigger).toHaveTextContent('DDJ-FLX4'))
    expect(trigger.querySelectorAll('svg')).toHaveLength(1)
    fireEvent.click(trigger)
    const same = screen.getByTestId('settings-headphones-option-device:ddj')
    expect(same).toHaveTextContent(i18n.t('settings.headphonesIsRoom'))
  })

  it('notes the option on the device the room plays on when the room is the system output', async () => {
    fakeOutputs([
      { deviceId: 'default', label: 'Default', groupId: 'g1' },
      { deviceId: 'spk', label: 'MacBook Speakers', groupId: 'g1' },
      { deviceId: 'ddj', label: 'DDJ-FLX4', groupId: 'g2' },
    ])
    renderTab({
      audioOutput: null,
      headphones: { kind: 'device', id: 'spk', label: 'MacBook Speakers' },
    })
    fireEvent.click(screen.getByTestId('settings-headphones'))
    await waitFor(() =>
      expect(screen.getByTestId('settings-headphones-option-device:spk')).toHaveTextContent(
        i18n.t('settings.headphonesIsRoom'),
      ),
    )
    expect(screen.getByTestId('settings-headphones-option-device:ddj')).not.toHaveTextContent(
      i18n.t('settings.headphonesIsRoom'),
    )
  })

  it('shows none when nothing is saved', () => {
    fakeOutputs(OUTPUTS)
    renderTab({ headphones: null })
    expect(screen.getByTestId('settings-headphones')).toHaveTextContent(
      i18n.t('settings.headphonesNone'),
    )
  })

  it('opens outside the scrolling panel like the other menus of the section', async () => {
    fakeOutputs(OUTPUTS)
    renderTab()
    const trigger = screen.getByTestId('settings-headphones')
    fireEvent.click(trigger)
    const listbox = await screen.findByTestId('settings-headphones-listbox')
    expect(trigger.closest('[data-testid="settings-section"]')?.contains(listbox)).toBe(false)
  })
})
