import { describe, expect, it } from 'vitest'
import { DJ_PROGRAMS, type DjProgram } from '../../../shared/djProgram'
import { unknownStores } from '../../../shared/recovery'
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

const UNKNOWN = (program: DjProgram) => ({ broke: unknownStores(program), waits: true })

describe.each(NAMES)('what to do about a library left half written, in %s', (lng) => {
  const tr = fixedT(lng)
  const stepsOf = (program: DjProgram, broke = unknownStores(program), waits = true) =>
    recoveryOf(program, { broke, waits }).steps.map(({ key, values }) => tr(key, values))

  // master.db put back beside a -wal that still holds frames: SQLite would play them over the copy.
  it('takes the -wal and the -shm of rekordbox away before its copy is put back', () => {
    const [aside, replace] = stepsOf('rekordbox')
    expect(aside).toContain('master.db-wal')
    expect(aside).toContain('master.db-shm')
    expect(replace).toContain('master.db.surco-backup')
  })

  it.each([
    ['traktor', 'collection.nml.surco-backup'],
    ['engine', 'm.db.surco-backup'],
    ['serato', 'serato-backups'],
  ] as const)('names the copy of %s', (program, copy) => {
    expect(stepsOf(program)[0]).toContain(copy)
  })

  // A hold of Surco 1.62 says nothing of what broke, and the wrong one of the two would take away
  // work that is fine.
  it('gives both copies of VirtualDJ when nobody knows which broke, and how to tell', () => {
    const [database, lists] = stepsOf('virtualdj')
    expect(database).toContain('database.xml')
    expect(database).toContain('virtualdj-backups')
    expect(lists).toContain('MyLists')
    expect(lists).toContain('virtualdj-backups/lists')
    expect(recoveryText(tr, 'virtualdj', UNKNOWN('virtualdj'))).toContain(tr('recovery.unsure'))
  })

  it('says where everything of an unknown copy of Serato goes, and not only its crates', () => {
    const [step] = stepsOf('serato')
    for (const name of ['database V2', '_Serato_', 'Subcrates']) expect(step).toContain(name)
  })

  it('does with each file what main says it has to be done with it', () => {
    const steps = stepsOf('virtualdj', [
      {
        store: 'database',
        files: [
          { path: '/vdj/a.surco-write', copy: null, left: {} },
          { path: '/vdj/b', copy: null, left: {} },
          { path: '/vdj/database.xml', copy: '/copies/database.xml', left: {} },
        ],
      },
      {
        store: 'lists',
        files: [{ path: '/vdj/MyLists', copy: '/copies/MyLists', folder: true, left: {} }],
      },
    ])
    expect(steps).toHaveLength(4)
    // Joined in a line, nobody can tell where a path with a comma in it ends.
    expect(steps[0].split('\n').slice(1)).toEqual(['/vdj/a.surco-write', '/vdj/b'])
    for (const [step, name] of [
      [steps[1], 'database.xml'],
      [steps[2], 'MyLists'],
    ]) {
      expect(step).toContain(`/copies/${name}`)
      expect(step).toContain(`/vdj/${name}`)
      expect(step).not.toMatch(/{{/)
    }
  })

  // Finder replaces a folder of the same name whole, with every crate nobody touched in it.
  it('copies the files of a folder one by one, and never says to put the folder over the other', () => {
    const steps = stepsOf('serato', [
      {
        store: 'library',
        files: ['database V2', 'Subcrates/A, B.crate', 'Subcrates/C.crate'].map((name) => ({
          path: `/usb/_Serato_/${name}`,
          copy: `/copies/USB/${name}`,
          left: {},
        })),
      },
    ])
    expect(steps).toHaveLength(3)
    expect(steps[0].split('\n')).toEqual([
      expect.any(String),
      '/usb/_Serato_/database V2',
      expect.any(String),
      '/copies/USB/database V2',
    ])
    expect(steps[1].split('\n')).toEqual([
      expect.any(String),
      '/usb/_Serato_/Subcrates',
      expect.any(String),
      '/copies/USB/Subcrates/A, B.crate',
      '/copies/USB/Subcrates/C.crate',
    ])
  })

  // Pressed first, it writes the library again and the one good copy is gone.
  it.each(['rekordbox', 'traktor', 'engine'] as const)(
    'leaves Apply now for the end in %s, since it replaces that copy',
    (program) => {
      const last = stepsOf(program).at(-1)
      expect(last).toContain(tr('rekordboxQueue.applyNow'))
      expect(last).toContain(tr('rekordboxQueue.discard'))
      expect(last).toBe(tr('recovery.step.finishReplaces'))
    },
  )

  it.each(['serato', 'virtualdj'] as const)(
    'does not say so of %s, which keeps every copy',
    (program) => {
      expect(stepsOf(program).at(-1)).toBe(tr('recovery.step.finish'))
    },
  )

  // With nothing left waiting the bar only has Discard, and Apply now is looked for in vain.
  it.each(DJ_PROGRAMS)('asks only for Discard in %s when nothing waits', (program) => {
    for (const broke of [unknownStores(program), []]) {
      const last = stepsOf(program, broke, false).at(-1)
      expect(last).toContain(tr('rekordboxQueue.discard'))
      expect(last).not.toContain(tr('rekordboxQueue.applyNow'))
    }
  })

  // Nothing was left to put back, which is not the same as nobody knowing what.
  it('has only the last step when it is known that nothing has to be put back', () => {
    for (const broke of [[], [{ store: 'lists' as const, files: [] }]]) {
      expect(stepsOf('virtualdj', broke)).toEqual([tr('recovery.step.finish')])
      expect(recoveryText(tr, 'virtualdj', { broke, waits: true })).not.toContain(
        tr('recovery.unsure'),
      )
    }
  })

  // That version let Surco write on while it was on hold, and the copy is older than those writes.
  it.each(DJ_PROGRAMS)('says when the copy of an old hold of %s is no longer good', (program) => {
    expect(recoveryText(tr, program, UNKNOWN(program))).toContain(tr('recovery.outdated'))
    expect(
      recoveryText(tr, program, { broke: [{ store: 'library', files: [] }], waits: true }),
    ).not.toContain(tr('recovery.outdated'))
  })

  it('has the whole of it as text, with each step numbered, for who copies it', () => {
    for (const program of DJ_PROGRAMS) {
      const text = recoveryText(tr, program, UNKNOWN(program))
      for (const [i, step] of stepsOf(program).entries())
        expect(text).toContain(`${i + 1}. ${step}`)
      expect(text).not.toMatch(/—|: |recovery\./)
    }
  })
})
