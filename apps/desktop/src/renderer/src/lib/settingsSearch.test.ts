import { describe, expect, it } from 'vitest'
import en from '../i18n/locales/en.json'
import es from '../i18n/locales/es.json'
import { groupByTab, searchSettings } from './settingsSearch'
import { SETTINGS_SEARCH_INDEX, type SettingsSearchEntry } from './settingsSearchIndex'

const dict: Record<string, string> = {
  'settings.traktorSync': 'Traktor collection',
  'settings.mp3Quality': 'MP3 quality',
  'settings.searchSynonyms.mp3Quality': 'bitrate, kbps',
  'settings.theme': 'Apariencia',
  'settings.language': 'Música',
}
const t = (k: string): string => dict[k] ?? k

const index: SettingsSearchEntry[] = [
  { id: 'mp3Quality', tab: 'conversion', label: 'settings.mp3Quality' },
  { id: 'traktorSync', tab: 'destination', label: 'settings.traktorSync' },
  { id: 'theme', tab: 'general', label: 'settings.theme' },
  { id: 'language', tab: 'general', label: 'settings.language' },
]

describe('searchSettings', () => {
  it('finds a setting by any part of its label, ignoring case, so a DJ can type the app name as they think of it', () => {
    const hits = searchSettings('TRAKTOR', index, t)
    expect(hits.map((h) => h.entry.id)).toEqual(['traktorSync'])
    expect(hits[0].text).toBe('Traktor collection')
    expect(hits[0].ranges).toEqual([[0, 7]])
    expect(hits[0].synonym).toBeNull()
  })

  it('ignores accents on both sides, since users type without them', () => {
    const musica = searchSettings('musica', index, t)
    expect(musica.map((h) => h.entry.id)).toEqual(['language'])
    expect(musica[0].ranges).toEqual([[0, 6]])
    expect(searchSettings('apariéncia', index, t).map((h) => h.entry.id)).toEqual(['theme'])
  })

  it('finds a setting through a synonym when the label uses other words', () => {
    const hits = searchSettings('bitrate', index, t)
    expect(hits.map((h) => h.entry.id)).toEqual(['mp3Quality'])
    expect(hits[0].synonym).toBe('bitrate')
    expect(hits[0].ranges).toEqual([])
  })

  it('lists label matches before synonym-only matches', () => {
    const withSynonym = (k: string): string =>
      k === 'settings.searchSynonyms.traktorSync' ? 'mp3 export' : t(k)
    const reordered: SettingsSearchEntry[] = [index[1], index[0]]
    expect(searchSettings('mp3', reordered, withSynonym).map((h) => h.entry.id)).toEqual([
      'mp3Quality',
      'traktorSync',
    ])
  })

  it('returns nothing for an empty or whitespace-only query, so the tabs stay', () => {
    expect(searchSettings('', index, t)).toEqual([])
    expect(searchSettings('   ', index, t)).toEqual([])
  })
})

describe('groupByTab', () => {
  it('groups hits by tab in sidebar order', () => {
    const groups = groupByTab(searchSettings('a', index, t))
    expect(groups.map((g) => g.tab)).toEqual(['general', 'conversion', 'destination'])
    expect(groups[0].hits.map((h) => h.entry.id)).toEqual(['theme', 'language'])
  })
})

describe('the shipped index', () => {
  const enT = (key: string): string => {
    const value = key
      .split('.')
      .reduce<unknown>((node, part) => (node as Record<string, unknown>)?.[part], en)
    return typeof value === 'string' ? value : key
  }
  const ids = (q: string) => searchSettings(q, SETTINGS_SEARCH_INDEX, enT).map((h) => h.entry.id)

  it.each([
    ['bitrate', 'mp3Quality'],
    ['kHz', 'sampleRate'],
    ['dark', 'theme'],
    ['LUFS', 'normalize.title'],
    ['loudness normalization', 'normalize.title'],
    ['iCloud', 'configDir'],
  ])(
    'finds a setting by the word a DJ would type (%s) even when the label says it otherwise',
    (q, id) => {
      expect(ids(q)).toContain(id)
    },
  )

  it('finds the new-track marking switch by typing what it does', () => {
    expect(ids('new tracks')).toContain('cueFlows.autoMarkNew')
  })

  it('finds the VirtualDJ folder in DJ programs, so a DJ who moved VirtualDJ can point Surco at it', () => {
    const enT = (k: string): string => {
      const found = k.split('.').reduce<unknown>((o, p) => (o as Record<string, unknown>)?.[p], en)
      return typeof found === 'string' ? found : k
    }
    const hits = searchSettings('virtualdj folder', SETTINGS_SEARCH_INDEX, enT)
    expect(hits.map((h) => [h.entry.id, h.entry.tab])).toContainEqual([
      'virtualdjLibraryDir',
      'programs',
    ])
  })

  it('still finds the editor options by the name the sidebar shows, now that the sub-tab is called Options', () => {
    expect(ids('editor')).toContain('tabs.editor')
  })

  it('sends the title format and the release date to Editor, where they now live', () => {
    const tabOf = (id: string) => SETTINGS_SEARCH_INDEX.find((e) => e.id === id)?.tab
    expect(tabOf('titleFormat')).toBe('editor')
    expect(tabOf('fullReleaseDate')).toBe('editor')
  })

  it('finds the headphones setting in General, right after the audio output', () => {
    const general = SETTINGS_SEARCH_INDEX.filter((e) => e.tab === 'general').map((e) => e.id)
    expect(general.indexOf('headphones')).toBe(general.indexOf('audioOutput') + 1)
    expect(ids('headphones')).toContain('headphones')
  })

  // Both checkboxes change what is left after a batch: a DJ who wants the list or the source
  // gone types what the label says and has to land on it, in their own language too.
  it.each([
    ['en', 'clearListAfterConvert', en],
    ['en', 'removeSourceAfterOutput', en],
    ['es', 'clearListAfterConvert', es],
    ['es', 'removeSourceAfterOutput', es],
  ])('finds %s «%s» under Output by typing its label', (_lang, id, locale) => {
    const tr = (key: string): string => {
      const value = key
        .split('.')
        .reduce<unknown>((node, part) => (node as Record<string, unknown>)?.[part], locale)
      return typeof value === 'string' ? value : key
    }
    const hits = searchSettings(tr(`settings.${id}`), SETTINGS_SEARCH_INDEX, tr)
    expect(hits.map((h) => [h.entry.id, h.entry.tab])).toContainEqual([id, 'destination'])
  })

  it('finds a tab with no labelled settings by its name', () => {
    expect(ids('shortcuts')).toContain('tabs.shortcuts')
  })

  it('only keeps synonyms for settings the index has, so none is translated in vain', () => {
    const synonymIds = Object.keys(
      (en.settings as Record<string, unknown>).searchSynonyms as Record<string, unknown>,
    )
    const indexIds = new Set(SETTINGS_SEARCH_INDEX.map((e) => e.id.split('.')[0]))
    expect(synonymIds.filter((id) => !indexIds.has(id))).toEqual([])
  })
})
