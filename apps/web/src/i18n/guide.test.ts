import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import appCa from '../../../desktop/src/renderer/src/i18n/locales/ca.json'
import appDe from '../../../desktop/src/renderer/src/i18n/locales/de.json'
import appEn from '../../../desktop/src/renderer/src/i18n/locales/en.json'
import appEs from '../../../desktop/src/renderer/src/i18n/locales/es.json'
import appFr from '../../../desktop/src/renderer/src/i18n/locales/fr.json'
import appIt from '../../../desktop/src/renderer/src/i18n/locales/it.json'
import appJa from '../../../desktop/src/renderer/src/i18n/locales/ja.json'
import appPtBR from '../../../desktop/src/renderer/src/i18n/locales/pt-BR.json'
import ca from './locales/ca.json'
import de from './locales/de.json'
import en from './locales/en.json'
import es from './locales/es.json'
import fr from './locales/fr.json'
import itIT from './locales/it.json'
import ja from './locales/ja.json'
import ptBR from './locales/pt-BR.json'

type Step = { lead: string; text: string }
type Section = {
  id: string
  group?: string
  title: string
  s: string
  body: string[]
  steps?: Step[]
  points: string[]
}
type Related = { anchor: string }

const LOCALES = [
  ['es', es],
  ['en', en],
  ['de', de],
  ['fr', fr],
  ['pt-BR', ptBR],
  ['ja', ja],
  ['ca', ca],
  ['it', itIT],
] as const

const sections = (locale: unknown) => (locale as { guide: { sections: Section[] } }).guide.sections

const words = (section: Section) =>
  [
    section.s,
    ...section.body,
    ...(section.steps ?? []).flatMap((st) => [st.lead, st.text]),
    ...section.points,
  ]
    .join(' ')
    .split(/\s+/)
    .filter(Boolean).length

describe('the guide teaches how, in a few steps', () => {
  it.each(LOCALES)('%s walks every section in two to four steps', (_, locale) => {
    for (const section of sections(locale)) {
      const steps = section.steps ?? []
      expect(steps.length, section.id).toBeGreaterThanOrEqual(2)
      expect(steps.length, section.id).toBeLessThanOrEqual(4)
      for (const step of steps) {
        expect(step.lead.trim(), section.id).not.toBe('')
        expect(step.text.trim(), section.id).not.toBe('')
      }
    }
  })

  it.each(LOCALES)('%s folds at most four notes under each section', (_, locale) => {
    for (const section of sections(locale)) {
      expect(section.points.length, section.id).toBeLessThanOrEqual(4)
    }
  })

  it.each([
    ['es', es],
    ['en', en],
  ] as const)('%s keeps every section readable in about a minute', (_, locale) => {
    for (const section of sections(locale)) {
      expect(words(section), section.id).toBeLessThanOrEqual(200)
    }
  })
})

describe('links into the guide', () => {
  it.each(LOCALES)('%s points every use case at a guide section that exists', (_, locale) => {
    const ids = new Set(sections(locale).map((s) => s.id))
    const anchors = (
      locale as { useCases: { cases: { related?: Related[] }[] } }
    ).useCases.cases.flatMap((c) => (c.related ?? []).map((r) => r.anchor))
    expect(anchors.filter((a) => !ids.has(a))).toEqual([])
  })
})

type Group = { id: string; title: string }

const groups = (locale: unknown) => (locale as { guide: { groups?: Group[] } }).guide.groups ?? []

describe('the guide is read in blocks, in the order Surco is used', () => {
  it.each(LOCALES)('%s puts every section in a block, one block after another', (_, locale) => {
    const order = groups(locale).map((g) => g.id)
    const seen = sections(locale).map((s) => s.group ?? '')
    const runs = seen.filter((g, i) => g !== seen[i - 1])
    expect(runs).toEqual(order)
    expect(groups(locale).every((g) => g.title.trim() !== '')).toBe(true)
  })

  it.each(LOCALES)('%s groups the sections the same way as en', (_, locale) => {
    expect(sections(locale).map((s) => s.group)).toEqual(sections(en).map((s) => s.group))
    expect(groups(locale).map((g) => g.id)).toEqual(groups(en).map((g) => g.id))
  })
})

describe('the guide teaches the player, the one screen where a DJ hears two tracks together', () => {
  it.each(LOCALES)(
    '%s explains the player in Sound, right after cleaning up vinyl rips',
    (lang, locale) => {
      const ids = sections(locale).map((s) => s.id)
      const player = sections(locale).find((s) => s.id === 'reproductor')
      expect(player?.group).toBe('sound')
      expect(ids.indexOf('reproductor')).toBe(ids.indexOf('declick') + 1)
      expect((player as Section & { shot?: string }).shot).toBe(`reproductor-${lang}.webp`)
    },
  )
})

const WITH_APP = [
  ['es', es, appEs, 'veintitrés'],
  ['en', en, appEn, 'twenty-three'],
  ['de', de, appDe, 'dreiundzwanzig'],
  ['fr', fr, appFr, 'vingt-trois'],
  ['pt-BR', ptBR, appPtBR, 'vinte e três'],
  ['ja', ja, appJa, '23'],
  ['ca', ca, appCa, 'vint-i-tres'],
  ['it', itIT, appIt, 'ventitré'],
] as const

const told = (section: Section | undefined) =>
  section
    ? [
        section.title,
        section.s,
        ...section.body,
        ...(section.steps ?? []).flatMap((st) => [st.lead, st.text]),
        ...section.points,
      ].join(' ')
    : ''

// A reader looks for the word the guide gives them on the button itself: a paraphrase, or the
// name of another language, sends them hunting for a control that is not there.
describe('the guide teaches the grid before the cues that sit on it', () => {
  it.each(WITH_APP)('%s aligns the grid right before marking cues', (lang, locale) => {
    const ids = sections(locale).map((s) => s.id)
    const grid = sections(locale).find((s) => s.id === 'rejilla')
    expect(grid?.group).toBe('out')
    expect(ids.indexOf('rejilla')).toBe(ids.indexOf('rekordbox') - 1)
    expect((grid as Section & { shot?: string }).shot).toBe(`rejilla-${lang}.webp`)
  })

  it.each(WITH_APP)(
    '%s names the align button, the batch, To review and the quick review as the app does',
    (_, locale, app) => {
      const text = told(sections(locale).find((s) => s.id === 'rejilla'))
      const cues = app.editor.cues
      expect(text).toContain(cues.grid.fit)
      expect(text).toContain(cues.gridBatch.adjust_other.replace('{{count}}', '12'))
      expect(text).toContain(app.sources.toReview)
      expect(text).toContain(cues.reviewRun.start)
      expect(text).toContain(cues.gridReview.back)
      expect(text).toContain(app.sidebar.filter.badGrid)
    },
  )
})

// A side is cut first and each song repaired after: the repair is chosen track by track.
describe('the guide splits a vinyl side before cleaning up its songs', () => {
  it.each(WITH_APP)(
    '%s names the command, the search and the button as the app does',
    (lang, locale, app) => {
      const ids = sections(locale).map((s) => s.id)
      const split = sections(locale).find((s) => s.id === 'separar')
      expect(split?.group).toBe('sound')
      expect(ids.indexOf('separar')).toBe(ids.indexOf('declick') - 1)
      expect((split as Section & { shot?: string }).shot).toBe(`separar-${lang}.webp`)
      const text = told(split)
      expect(text).toContain(app.trackList.context.splitSide)
      expect(text).toContain(app.splitSide.findRelease)
      expect(text).toContain(app.splitSide.split_other.replace('{{count}}', '2'))
    },
  )

  // The recipe kept saying Surco could not do this for a whole release after it could.
  it.each(WITH_APP)('%s sends the vinyl recipe to that section', (_, locale, app) => {
    const recipe = (
      locale as unknown as {
        useCases: { cases: { id: string; steps: { text: string }[]; related: Related[] }[] }
      }
    ).useCases.cases.find((c) => c.id === 'vinyl')
    expect(recipe?.related.map((r) => r.anchor)).toContain('separar')
    expect(recipe?.steps.map((s) => s.text).join(' ')).toContain(app.trackList.context.splitSide)
  })
})

describe('the cue section tells Auto mark and the flows as v1.55 ships them', () => {
  it.each(WITH_APP)(
    '%s names the flow a new install starts on and the two ways to share one',
    (_, locale, app) => {
      const text = told(sections(locale).find((s) => s.id === 'rekordbox'))
      expect(text).toContain(app.cueFlows.builtIn['entrada-y-drop'])
      expect(text).toContain(app.editor.cues.auto.button)
      expect(text).toContain(app.settings.cueFlows.copyLink)
      expect(text).toContain(app.settings.cueFlows.exportFile)
      expect(text).toContain('✕')
    },
  )
})

describe('the guide teaches the smart lists where the playlists are organised', () => {
  it.each(WITH_APP)('%s builds a smart list right after the DJ programs', (lang, locale, app) => {
    const ids = sections(locale).map((s) => s.id)
    const lists = sections(locale).find((s) => s.id === 'listas')
    expect(lists?.group).toBe('out')
    expect(ids.indexOf('listas')).toBe(ids.indexOf('exportar') + 1)
    expect((lists as Section & { shot?: string }).shot).toBe(`listas-${lang}.webp`)
    const text = told(lists)
    expect(text).toContain(app.sources.smart.new)
    expect(text).toContain(app.sources.tree.newPlaylist)
    expect(text).toContain(app.settings.djReach.update)
    expect(text).toContain(app.settings.tabs.programs)
    expect(text).toContain(app.sources.smart.editRules)
  })
})

describe('what the guide promises on its way in', () => {
  // A section with no file shows "screenshot coming soon" on the published page.
  it.each(WITH_APP)('%s has a screenshot on disk for every section', (_, locale) => {
    const missing = sections(locale)
      .map((s) => (s as Section & { shot: string }).shot)
      .filter((shot) => !existsSync(resolve(__dirname, '../../public/guide', shot)))
    expect(missing).toEqual([])
  })

  it.each(WITH_APP)('%s counts the steps it has', (_, locale, _app, count) => {
    expect(sections(locale).length).toBe(23)
    expect((locale as { guide: { lede: string } }).guide.lede).toContain(count)
  })
})
