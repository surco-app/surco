import { describe, expect, it } from 'vitest'
import { DJ_PROGRAMS, type DjProgram } from '../../../shared/djProgram'
import { type MovedTrack, unknownStores } from '../../../shared/recovery'
import i18n from '../i18n'
import ca from '../i18n/locales/ca.json'
import de from '../i18n/locales/de.json'
import en from '../i18n/locales/en.json'
import es from '../i18n/locales/es.json'
import fr from '../i18n/locales/fr.json'
import itIT from '../i18n/locales/it.json'
import ja from '../i18n/locales/ja.json'
import ptBR from '../i18n/locales/pt-BR.json'
import { recoveryOf, recoveryText, sayLine } from './recovery'

const LOCALES = { en, es, de, fr, 'pt-BR': ptBR, ja, ca, it: itIT }
const NAMES = Object.keys(LOCALES) as (keyof typeof LOCALES)[]

function fixedT(lng: keyof typeof LOCALES) {
  if (!i18n.hasResourceBundle(lng, 'translation'))
    i18n.addResourceBundle(lng, 'translation', LOCALES[lng])
  return i18n.getFixedT(lng)
}

const SKIP: Record<keyof typeof LOCALES, RegExp> = {
  en: /skip/,
  es: /sáltate/,
  de: /überspring/,
  fr: /passe l’étape/,
  'pt-BR': /pule/,
  ja: /飛ばします/,
  ca: /salta't/,
  it: /salta/,
}

const UNKNOWN = (program: DjProgram) => ({ broke: unknownStores(program), waits: true })

describe.each(NAMES)('what to do about a library left half written, in %s', (lng) => {
  const tr = fixedT(lng)
  const stepsOf = (program: DjProgram, broke = unknownStores(program), waits = true) =>
    recoveryOf(program, { broke, waits }).steps.map((step) =>
      step.map((line) => sayLine(tr, line)).join('\n'),
    )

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
      ['/usb/_Serato_/database V2', '/copies/USB/database V2'],
      [
        '/usb/_Serato_/Subcrates/A, B.crate',
        '/usb/_Serato_/Subcrates/C.crate',
        '/copies/USB/Subcrates/A, B.crate',
        '/copies/USB/Subcrates/C.crate',
      ],
      [],
    ])
    for (const step of steps) expect(step).not.toMatch(/{{/)
  })

  // Only the DJ knows before which of them he put it back, and that one can be any.
  it('gives every copy of what broke more than once, each under its local time and oldest first', () => {
    const times = [Date.UTC(2026, 11, 31, 10), Date.UTC(2026, 11, 31, 11), Date.UTC(2027, 0, 1, 9)]
    const files = [
      at('/vdj/database.xml', ...times.map((t, i): [string, number] => [`/${i}/database.xml`, t])),
    ]
    const broke = [{ store: 'database' as const, files }]
    const [step] = stepsOf('virtualdj', broke)
    expect(step.split('\n').slice(3)).toEqual(
      times.flatMap((t, i) => [tr('recovery.step.before', { at: t }), `/${i}/database.xml`]),
    )
    const said = new Intl.DateTimeFormat(lng, { dateStyle: 'medium', timeStyle: 'medium' })
    for (const t of times) expect(step).toContain(said.format(t))
    expect(
      recoveryText(tr, 'virtualdj', { broke, waits: true }).split(tr('recovery.again')),
    ).toHaveLength(2)
  })

  // The rule skips a step with no failure after the library was put back: it needs its time too.
  it('says when a file broke that broke only once, if the rest broke again', () => {
    const [once, , twice] = [1, 2, 3].map((day) => Date.UTC(2027, 0, day, 9))
    const [step] = stepsOf('serato', [
      {
        store: 'library',
        files: [
          at('/c/A.crate', ['/1/A.crate', once]),
          at('/d/B', ['/1/B', once], ['/2/B', twice]),
        ],
      },
    ])
    expect(step).toContain(tr('recovery.step.before', { at: once }))
  })

  it('has the one kept under another name called as the file it is of', () => {
    const [step] = stepsOf('traktor', [
      { store: 'library', files: [at('/t/collection.nml', ['/b/collection.nml.surco-backup', 1])] },
    ])
    expect(step).toContain(tr('recovery.step.as', { file: 'collection.nml' }))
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

  it('says before which failure there was nothing to put back, and before which there was', () => {
    const [step] = stepsOf('serato', [
      {
        store: 'library',
        files: [at('/usb/New.crate', [null, 1], ['/2/New.crate', Date.UTC(2027, 0, 1, 9)])],
      },
    ])
    expect(step.split('\n').slice(-3)).toEqual([
      tr('recovery.step.nothing', { at: 1 }),
      tr('recovery.step.before', { at: Date.UTC(2027, 0, 1, 9) }),
      '/2/New.crate',
    ])
  })

  // A DJ who did put it back and finds no later copy stops reading there. Last, after "use the
  // oldest", it read as if it was for who never did.
  it('says to skip the step right after which copy to use, and leaves who never did for the end', () => {
    const said = tr('recovery.again').match(/[^.。]+[.。]/g) as string[]
    expect(said).toHaveLength(3)
    expect(said[1]).toMatch(SKIP[lng])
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

  // The copy is from before they moved. It is done in the program once the steps are over, and
  // "the last step" the text sends to has to be the one that ends the hold.
  it('names after the steps the tracks that moved since, and apart those whose cues may be off', () => {
    const broke = [
      { store: 'library' as const, files: [at('/c/database V2', ['/1/database V2', 1])] },
    ]
    const moved: MovedTrack[] = [
      { path: '/m/b.wav' },
      { path: '/n/b.wav' },
      { path: '/m/c.wav', inPlace: true },
    ]
    const told = (of?: MovedTrack[]) => recoveryOf('serato', { broke, waits: true, moved: of })
    const since = (of?: MovedTrack[]) =>
      told(of).after.map((lines) => lines.map((line) => sayLine(tr, line)))
    expect(told(moved).steps).toEqual(told().steps)
    expect(since(moved)).toEqual([
      [tr('recovery.step.newFile', { program: 'Serato' }), 'b.wav'],
      [tr('recovery.step.cues', { program: 'Serato' }), 'c.wav'],
    ])
    expect(since(moved.slice(0, 1))).toHaveLength(1)
    expect(since()).toEqual([])
    expect(recoveryText(tr, 'serato', { broke, waits: true, moved }).split('\n').slice(-1)).toEqual(
      ['c.wav'],
    )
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
