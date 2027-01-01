import { describe, expect, it } from 'vitest'
import { DJ_PROGRAMS } from '../../../shared/djProgram'
import i18n from '../i18n'
import ca from '../i18n/locales/ca.json'
import de from '../i18n/locales/de.json'
import en from '../i18n/locales/en.json'
import es from '../i18n/locales/es.json'
import fr from '../i18n/locales/fr.json'
import itIT from '../i18n/locales/it.json'
import ja from '../i18n/locales/ja.json'
import ptBR from '../i18n/locales/pt-BR.json'
import { recoveryOf, recoveryText } from './recovery'

const LOCALES = { en, es, de, fr, 'pt-BR': ptBR, ja, ca, it: itIT }
const NAMES = Object.keys(LOCALES) as (keyof typeof LOCALES)[]

function fixedT(lng: keyof typeof LOCALES) {
  if (!i18n.hasResourceBundle(lng, 'translation'))
    i18n.addResourceBundle(lng, 'translation', LOCALES[lng])
  return i18n.getFixedT(lng)
}

describe.each(NAMES)('what to do about a library left half written, in %s', (lng) => {
  const tr = fixedT(lng)
  const stepsOf = (...args: Parameters<typeof recoveryOf>) =>
    recoveryOf(...args).steps.map(({ key, values }) => tr(key, values))

  // master.db put back beside a -wal that still holds frames: SQLite would play them over the copy.
  it('takes the -wal and the -shm of rekordbox away before its copy is put back', () => {
    const [aside, replace] = stepsOf('rekordbox', 'library')
    expect(aside).toContain('master.db-wal')
    expect(aside).toContain('master.db-shm')
    expect(replace).toContain('master.db.surco-backup')
  })

  it.each([
    ['traktor', 'collection.nml.surco-backup'],
    ['engine', 'm.db.surco-backup'],
    ['serato', 'serato-backups'],
    ['virtualdj', 'virtualdj-backups'],
  ] as const)('names the copy of %s', (program, copy) => {
    expect(stepsOf(program, 'library')[0]).toContain(copy)
  })

  // VirtualDJ keeps its lists apart from its database, each with its own copies.
  it('puts back of VirtualDJ what the change was about', () => {
    expect(stepsOf('virtualdj', 'library')[0]).toContain('database.xml')
    expect(stepsOf('virtualdj', 'lists')[0]).toContain('MyLists')
    expect(stepsOf('virtualdj', 'lists')[0]).toContain('virtualdj-backups/lists')
  })

  // Pressed first, it writes the library again and the one good copy is gone.
  it.each(['rekordbox', 'traktor', 'engine'] as const)(
    'leaves Apply now for the end in %s, since it replaces that copy',
    (program) => {
      const last = stepsOf(program, 'library').at(-1)
      expect(last).toContain(tr('rekordboxQueue.applyNow'))
      expect(last).toContain(tr('rekordboxQueue.discard'))
      expect(last).toBe(tr('recovery.step.finishReplaces'))
    },
  )

  it.each(['serato', 'virtualdj'] as const)(
    'does not say so of %s, which keeps every copy',
    (program) => {
      expect(stepsOf(program, 'library').at(-1)).toBe(tr('recovery.step.finish'))
    },
  )

  it('has the whole of it as text, with each step numbered, for who copies it', () => {
    for (const program of DJ_PROGRAMS) {
      const text = recoveryText(tr, program, 'library')
      for (const [i, step] of stepsOf(program, 'library').entries())
        expect(text).toContain(`${i + 1}. ${step}`)
      expect(text).not.toMatch(/—|: /)
    }
  })
})
