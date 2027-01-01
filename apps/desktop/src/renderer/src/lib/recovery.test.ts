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
  // Taken away without it, the work they hold is lost.
  it('moves the -wal and the -shm of rekordbox in one step with its master.db, and never alone', () => {
    const files = [{ path: '/rb/master.db', copies: [{ path: '/copies/master.db', at: 1 }] }]
    for (const broke of [unknownStores('rekordbox'), [{ store: 'library' as const, files }]]) {
      const steps = stepsOf('rekordbox', broke)
      expect(steps).toHaveLength(2)
      for (const name of ['master.db', 'master.db-wal', 'master.db-shm'])
        expect(
          steps[0].split('\n').some((line) => line.endsWith(name)),
          name,
        ).toBe(true)
    }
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

  const at = (path: string, ...copies: [string | null, number][]) => ({
    path,
    copies: copies.map(([copy, when]) => ({ path: copy, at: when })),
  })

  // Joined in a line, nobody can tell where a path with a comma in it ends. Put over what is
  // there, a copy would destroy it, so what is there is named first.
  it('moves away what is there before it puts in each copy, a path on each line', () => {
    const steps = stepsOf('serato', [
      {
        store: 'library',
        files: [
          at('/usb/_Serato_/New.crate', [null, 1]),
          ...['database V2', 'Subcrates/A, B.crate', 'Subcrates/C.crate'].map((name) =>
            at(`/usb/_Serato_/${name}`, [`/copies/USB/${name}`, 1]),
          ),
        ],
      },
    ])
    expect(steps.map((step) => step.split('\n').filter((line) => line.startsWith('/')))).toEqual([
      ['/usb/_Serato_/New.crate'],
      ['/usb/_Serato_/database V2', '/usb/_Serato_', '/copies/USB/database V2'],
      [
        '/usb/_Serato_/Subcrates/A, B.crate',
        '/usb/_Serato_/Subcrates/C.crate',
        '/usb/_Serato_/Subcrates',
        '/copies/USB/Subcrates/A, B.crate',
        '/copies/USB/Subcrates/C.crate',
      ],
      [],
    ])
    for (const step of steps) expect(step).not.toMatch(/{{/)
  })

  // Only the DJ knows whether he had put it back in between, and when he did.
  it('gives the first copy and the last of what broke more than once, each with its local time', () => {
    const times = [Date.UTC(2026, 11, 31, 10), Date.UTC(2026, 11, 31, 11), Date.UTC(2027, 0, 1, 9)]
    const files = [
      at('/vdj/database.xml', ...times.map((t, i): [string, number] => [`/${i}/database.xml`, t])),
    ]
    const broke = [{ store: 'database' as const, files }]
    const [step] = stepsOf('virtualdj', broke)
    const said = (t: number) =>
      new Intl.DateTimeFormat(lng, { dateStyle: 'medium', timeStyle: 'medium' }).format(t)
    const order = [said(times[0]), '/0/database.xml', said(times[2]), '/2/database.xml']
    const places = order.map((part) => step.indexOf(part))
    expect(places).not.toContain(-1)
    expect(places).toEqual([...places].sort((a, b) => a - b))
    expect(step).not.toContain('/1/database.xml')
    expect(recoveryText(tr, 'virtualdj', { broke, waits: true })).toContain(tr('recovery.again'))
  })

  // A step gives its time once: a file that broke at another moment would be told with a wrong one.
  it('does not put together files that broke at different times', () => {
    const last = Date.UTC(2027, 0, 3, 9)
    const files = [
      at('/c/A.crate', ['/1/A.crate', Date.UTC(2027, 0, 1, 9)], ['/2/A.crate', last]),
      at('/c/B.crate', ['/1/B.crate', Date.UTC(2027, 0, 2, 9)], ['/2/B.crate', last]),
    ]
    const steps = stepsOf('serato', [{ store: 'library', files }])
    expect(steps.filter((step) => step.includes('.crate'))).toHaveLength(2)
  })

  it('only takes out what was not there before the first failure, unless it was put right since', () => {
    const [step] = stepsOf('serato', [
      {
        store: 'library',
        files: [at('/usb/New.crate', [null, 1], ['/2/New.crate', Date.UTC(2027, 0, 1, 9)])],
      },
    ])
    expect(step).toContain('/2/New.crate')
    expect(step).toContain('2027')
  })

  it('says nothing of a second failure when there was one', () => {
    const files = [at('/vdj/database.xml', ['/1/database.xml', 1])]
    expect(
      recoveryText(tr, 'virtualdj', { broke: [{ store: 'database', files }], waits: true }),
    ).not.toContain(tr('recovery.again'))
  })

  // With nothing left waiting the bar only has Discard, and Apply now is looked for in vain.
  it.each(DJ_PROGRAMS)('asks only for Discard in %s when nothing waits', (program) => {
    for (const broke of [unknownStores(program), []]) {
      const last = stepsOf(program, broke, false).at(-1)
      expect(last).toContain(tr('rekordboxQueue.discard'))
      expect(last).not.toContain(tr('rekordboxQueue.applyNow'))
      expect(stepsOf(program, broke).at(-1)).toContain(tr('rekordboxQueue.applyNow'))
      expect(recoveryText(tr, program, { broke, waits: false })).not.toContain(
        tr('recovery.waiting'),
      )
      expect(recoveryText(tr, program, { broke, waits: true })).toContain(tr('recovery.waiting'))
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
      expect(text).not.toMatch(/—|: |recovery\.|undefined/)
    }
  })
})
