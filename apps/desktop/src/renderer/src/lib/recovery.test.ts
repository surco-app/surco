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
    const [aside, replace] = stepsOf('rekordbox', [])
    expect(aside).toContain('master.db-wal')
    expect(aside).toContain('master.db-shm')
    expect(replace).toContain('master.db.surco-backup')
  })

  it.each([
    ['traktor', 'collection.nml.surco-backup'],
    ['engine', 'm.db.surco-backup'],
    ['serato', 'serato-backups'],
  ] as const)('names the copy of %s', (program, copy) => {
    expect(stepsOf(program, [])[0]).toContain(copy)
  })

  // A hold of Surco 1.62 says nothing of what broke, and the wrong one of the two would take away
  // work that is fine.
  it('gives both copies of VirtualDJ when nobody knows which broke, and how to tell', () => {
    const [database, lists] = stepsOf('virtualdj', [])
    expect(database).toContain('database.xml')
    expect(database).toContain('virtualdj-backups')
    expect(lists).toContain('MyLists')
    expect(lists).toContain('virtualdj-backups/lists')
    expect(recoveryText(tr, 'virtualdj', [])).toContain(tr('recovery.unsure'))
  })

  it('says where everything of an unknown copy of Serato goes, and not only its crates', () => {
    const [step] = stepsOf('serato', [])
    for (const name of ['database V2', '_Serato_', 'Subcrates']) expect(step).toContain(name)
  })

  it('does with each file what main says it has to be done with it', () => {
    const steps = stepsOf('virtualdj', [
      {
        store: 'database',
        steps: [
          { do: 'remove', paths: ['/vdj/a.surco-write', '/vdj/b'] },
          { do: 'file', from: '/copies/database.xml', to: '/vdj/database.xml' },
        ],
      },
      { store: 'lists', steps: [{ do: 'folder', from: '/copies/MyLists', to: '/vdj/MyLists' }] },
    ])
    expect(steps).toHaveLength(4)
    expect(steps[0]).toContain('/vdj/a.surco-write, /vdj/b')
    for (const [step, name] of [
      [steps[1], 'database.xml'],
      [steps[2], 'MyLists'],
    ]) {
      expect(step).toContain(`/copies/${name}`)
      expect(step).toContain(`/vdj/${name}`)
      expect(step).not.toMatch(/{{/)
    }
  })

  // Pressed first, it writes the library again and the one good copy is gone.
  it.each(['rekordbox', 'traktor', 'engine'] as const)(
    'leaves Apply now for the end in %s, since it replaces that copy',
    (program) => {
      const last = stepsOf(program, []).at(-1)
      expect(last).toContain(tr('rekordboxQueue.applyNow'))
      expect(last).toContain(tr('rekordboxQueue.discard'))
      expect(last).toBe(tr('recovery.step.finishReplaces'))
    },
  )

  it.each(['serato', 'virtualdj'] as const)(
    'does not say so of %s, which keeps every copy',
    (program) => {
      expect(stepsOf(program, []).at(-1)).toBe(tr('recovery.step.finish'))
    },
  )

  it('has the whole of it as text, with each step numbered, for who copies it', () => {
    for (const program of DJ_PROGRAMS) {
      const text = recoveryText(tr, program, [])
      for (const [i, step] of stepsOf(program, []).entries())
        expect(text).toContain(`${i + 1}. ${step}`)
      expect(text).not.toMatch(/—|: /)
    }
  })
})
