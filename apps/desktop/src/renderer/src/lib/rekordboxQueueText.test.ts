import type { TFunction } from 'i18next'
import { describe, expect, it } from 'vitest'
import type {
  RekordboxEditRefusal,
  RekordboxPlaylistEdit,
  RekordboxQueueNotice,
} from '../../../shared/types'
import i18n from '../i18n'
import ca from '../i18n/locales/ca.json'
import de from '../i18n/locales/de.json'
import en from '../i18n/locales/en.json'
import es from '../i18n/locales/es.json'
import fr from '../i18n/locales/fr.json'
import itIT from '../i18n/locales/it.json'
import ja from '../i18n/locales/ja.json'
import ptBR from '../i18n/locales/pt-BR.json'
import {
  appliedResult,
  ENGINE_QUEUE_WORDS,
  issueNotices,
  partText,
  pillText,
  type QueueWords,
  REKORDBOX_QUEUE_WORDS,
  SERATO_QUEUE_WORDS,
  TRAKTOR_QUEUE_WORDS,
  VIRTUALDJ_QUEUE_WORDS,
} from './rekordboxQueueText'

const tr = i18n.getFixedT('en')

const LOCALES = { en, es, de, fr, 'pt-BR': ptBR, ja, ca, it: itIT }

function fixedT(lng: string, bundle: object) {
  if (!i18n.hasResourceBundle(lng, 'translation'))
    i18n.addResourceBundle(lng, 'translation', bundle)
  return i18n.getFixedT(lng)
}

function rows(
  notices: RekordboxQueueNotice[],
  words: QueueWords = REKORDBOX_QUEUE_WORDS,
  t: TFunction = tr,
) {
  return appliedResult(t, { tracks: 0, changes: 0, notices, written: [] }, words).notices[0]?.rows
}

const unknown = (words: QueueWords) =>
  appliedResult(tr, { refused: 'write-unknown' }, words).notices[0].detail

describe('rekordbox queue text', () => {
  it('counts tracks first, tree changes otherwise, and hides with nothing waiting', () => {
    expect(pillText(tr, { tracks: 3, changes: 1, items: [] })).toBe(
      '3 tracks wait for you to close rekordbox',
    )
    expect(pillText(tr, { tracks: 0, changes: 2, items: [] })).toBe(
      '2 changes wait for you to close rekordbox',
    )
    expect(pillText(tr, { tracks: 0, changes: 0, items: [] })).toBeNull()
  })

  // rekordbox was closed and the pill still asked to close it: the wait was for the drive.
  it('says what waits for a collection on a disconnected drive waits for the drive', () => {
    expect(pillText(tr, { tracks: 1, changes: 0, items: [], unplugged: true })).toBe(
      '1 track waits for you to connect the rekordbox drive',
    )
    expect(pillText(tr, { tracks: 0, changes: 2, items: [], unplugged: true })).toBe(
      '2 changes wait for you to connect the rekordbox drive',
    )
    expect(
      pillText(tr, { tracks: 1, changes: 0, items: [], unplugged: true }, TRAKTOR_QUEUE_WORDS),
    ).toBe('1 track waits for you to connect the Traktor drive')
  })

  // rekordbox was closed and the pill still asked to close it: what waited is being written.
  it('says what waits is going in once the program is closed and it is being written', () => {
    expect(pillText(tr, { tracks: 310, changes: 0, items: [], writing: true })).toBe(
      'Writing 310 tracks to rekordbox',
    )
    expect(pillText(tr, { tracks: 0, changes: 1, items: [], writing: true })).toBe(
      'Writing 1 change to rekordbox',
    )
    expect(
      pillText(tr, { tracks: 2, changes: 0, items: [], writing: true }, ENGINE_QUEUE_WORDS),
    ).toBe('Writing 2 tracks to Engine DJ')
    const es = fixedT('es', LOCALES.es)
    expect(pillText(es, { tracks: 310, changes: 0, items: [], writing: true })).toBe(
      'Escribiendo 310 pistas en rekordbox',
    )
    const de = fixedT('de', LOCALES.de)
    expect(pillText(de, { tracks: 310, changes: 0, items: [], writing: true })).toBe(
      '310 Tracks werden in rekordbox geschrieben',
    )
  })

  it('says the queue is on hold after a write left the collection unknown, whatever waits', () => {
    expect(pillText(tr, { tracks: 3, changes: 0, items: [], halted: true })).toBe(
      'rekordbox changes on hold',
    )
  })

  it.each([
    ['es', es.rekordboxQueue.halted],
    ['en', tr('rekordboxQueue.halted')],
    ['de', de.rekordboxQueue.halted],
    ['fr', fr.rekordboxQueue.halted],
    ['pt-BR', ptBR.rekordboxQueue.halted],
    ['ca', ca.rekordboxQueue.halted],
    ['it', itIT.rekordboxQueue.halted],
  ])(
    'warns in %s that Apply now on a held queue replaces the backup copy the user may need',
    (_lng, text) => {
      expect(text).toContain('master.db.surco-backup')
    },
  )

  it('says in Spanish that the queue is pending for another collection', () => {
    expect(es.rekordboxQueue.pillElsewhere_other).toBe(
      '{{count}} pendientes de otra colección de rekordbox',
    )
  })

  it('counts how much waits for another collection when nothing waits for this one, so the pill is not a bare warning', () => {
    expect(pillText(tr, { tracks: 0, changes: 0, items: [], elsewhere: 2 })).toBe(
      '2 waiting for another rekordbox collection',
    )
  })

  // Each collection keeps its own queue: what waits for this one is what closing rekordbox
  // now applies, so the pill counts it and leaves the other collection to the panel.
  it('counts what waits for this collection even while another collection waits too', () => {
    expect(pillText(tr, { tracks: 1, changes: 0, items: [], elsewhere: 2 })).toBe(
      '1 track waits for you to close rekordbox',
    )
  })

  it('points at the first cue left off the grid, so the notice can take the DJ to it', () => {
    const unfit = { code: 'cues-unfit' as const, track: 'Pray', count: 2, contentId: '7', ms: 1000 }
    expect(rows([unfit])?.[0].goTo).toEqual({ contentId: '7', ms: 1000 })
    expect(appliedResult(tr, { tracks: 2, changes: 0, notices: [], written: [] })).toEqual({
      done: 'Done in rekordbox · 2 tracks',
      notices: [],
    })
  })

  it('names what happens to each track', () => {
    expect(partText(tr, { kind: 'playlists', names: ['Makina', 'Cierre'] })).toBe(
      'to Makina, Cierre',
    )
    expect(partText(tr, { kind: 'collection' })).toBe('added to the collection')
    expect(partText(tr, { kind: 'tree', edit: 'rename' })).toBe('rename')
  })

  it('names a waiting Matching pair in the queue pill', () => {
    expect(partText(tr, { kind: 'matching', action: 'add', pair: ['1', '2'] })).toBe('Matching')
  })

  it('names a waiting comment in the queue pill in every language, so the DJ sees only the comment is coming', () => {
    expect(partText(tr, { kind: 'comment' })).toBe('comment')
    expect([es, en, ca, de, fr, itIT, ja, ptBR].map((l) => l.rekordboxQueue.part.comment)).toEqual([
      'comentario',
      'comment',
      'comentari',
      'Kommentar',
      'commentaire',
      'commento',
      'コメント',
      'comentário',
    ])
  })

  // A kind with no words rendered its raw key in the pending pill; the record is typed over every
  // kind, so a new one cannot be added without being listed here, and listing it checks the words.
  it('has words in every locale for every kind of edit', () => {
    const kinds: Record<RekordboxPlaylistEdit['kind'], true> = {
      create: true,
      rename: true,
      delete: true,
      add: true,
      move: true,
      reorder: true,
      remove: true,
      insertSeparator: true,
      moveNode: true,
      sortNodes: true,
    }
    for (const [lng, bundle] of Object.entries(LOCALES)) {
      const t = fixedT(lng, bundle)
      for (const edit of Object.keys(kinds) as RekordboxPlaylistEdit['kind'][])
        expect(partText(t, { kind: 'tree', edit }), `${lng} ${edit}`).not.toMatch(
          /^rekordboxQueue\./,
        )
    }
  })

  it('names a node move in the queue pill', () => {
    expect(partText(tr, { kind: 'tree', edit: 'moveNode' })).toBe('move')
  })

  // A batch used to come back as one paragraph, a sentence per track: six tracks and four
  // playlist refusals filled the window. The line says what landed, and each reason gets
  // one row with the tracks it hit, so the DJ reads why first and who second.
  it('says what landed in one line and gathers the tracks rekordbox kept under one row per reason', () => {
    expect(
      appliedResult(tr, {
        tracks: 6,
        changes: 0,
        notices: [
          { code: 'playlist-changed', track: 'Madagascar', playlist: 'Warm Up' },
          { code: 'playlist-changed', track: 'Soca Boys', playlist: 'Warm Up' },
          { code: 'cues-unfit', track: 'Rave Allstars', count: 16, contentId: '7', ms: 1000 },
          { code: 'playlist-changed', track: 'Oxia', playlist: 'Warm Up' },
          { code: 'playlist-changed', track: 'Bam Bam', playlist: 'Cierre' },
        ],
        written: [],
      }).notices,
    ).toEqual([
      {
        key: expect.any(String),
        text: 'Done in rekordbox · 6 tracks',
        tone: 'warn',
        rows: [
          {
            title: '3 tracks not changed in Warm Up',
            sub: 'It changed in rekordbox · Madagascar, Soca Boys, Oxia',
          },
          {
            title: '16 cues off rekordbox’s beats',
            sub: 'Left where they were. Check them · Rave Allstars',
            goTo: { contentId: '7', ms: 1000 },
          },
          {
            title: '1 track not changed in Cierre',
            sub: 'It changed in rekordbox · Bam Bam',
          },
        ],
      },
    ])
  })

  it('names each track once in its row even when the same reason came back for it twice', () => {
    expect(
      rows([
        { code: 'cues-changed', track: 'Tengo' },
        { code: 'cues-changed', track: 'Tengo' },
      ])?.[0].sub,
    ).toBe('Changed in rekordbox. Mark them again · Tengo')
  })

  it('says why a track or an edit was skipped, for every notice code that can arrive', () => {
    const say = (notice: RekordboxQueueNotice) => {
      const r = rows([notice])?.[0]
      return `${r?.title} | ${r?.sub}`
    }
    expect(say({ code: 'ambiguous', track: 'Bam Bam' })).toBe(
      '1 track not added to rekordbox | Twice in rekordbox · Bam Bam',
    )
    expect(say({ code: 'file-missing', track: 'Bam Bam' })).toBe(
      '1 track not added to rekordbox | The file is gone · Bam Bam',
    )
    expect(say({ code: 'not-added', track: 'Bam Bam' })).toBe(
      '1 track not added to rekordbox | The file could not be read · Bam Bam',
    )
    expect(say({ code: 'playlist-gone', track: 'Bam Bam', playlist: 'Makina' })).toBe(
      '1 track not added to Makina | It is no longer in rekordbox · Bam Bam',
    )
    expect(say({ code: 'edit-changed', playlist: 'Makina' })).toBe(
      'Makina not changed | It changed in rekordbox',
    )
    expect(say({ code: 'not-in-library', track: 'Tengo' })).toBe(
      '1 track no longer in rekordbox | Playlists not changed · Tengo',
    )
    expect(say({ code: 'repoint-occupied', track: 'Pista.aiff' })).toBe(
      '1 track kept on the original file | Another track in rekordbox has that file · Pista.aiff',
    )
  })

  // They were saved: in amber among what was left out, the DJ would go and look for a problem.
  it('tells the cues rekordbox only nudged onto its grid as done, not as something left out', () => {
    const nudged = { code: 'cues-adjusted' as const, track: 'Pray', moved: 4, maxMs: 7 }
    const applied = { tracks: 1, changes: 0, written: [] }
    expect(appliedResult(tr, { ...applied, notices: [nudged] })).toEqual({
      done: 'Done in rekordbox · 1 track · 4 cues moved onto rekordbox’s grid · The furthest 7 ms · Pray',
      notices: [],
    })
    const lost = { code: 'cues-changed' as const, track: 'Tengo' }
    expect(appliedResult(tr, { ...applied, notices: [nudged, lost] }).notices[0].rows).toHaveLength(
      2,
    )
  })

  const refusal = (refused: RekordboxEditRefusal, words?: QueueWords) =>
    appliedResult(tr, { refused }, words).notices[0]

  it('says the copy failed and that it will try again', () => {
    expect(refusal('backup-failed')).toEqual({
      key: 'refused',
      tone: 'bad',
      text: 'Changes not saved to rekordbox',
      why: 'No backup. Surco retries when it closes',
      rows: [],
    })
  })

  // A big batch goes in several writes: when a later one fails, the tracks of the earlier ones
  // are in rekordbox, and a refusal saying nothing changed would send the DJ looking for them.
  // Headed by what went in, a red notice would read as a success.
  it('says what earlier writes of a failed batch put in and that the rest could not be saved', () => {
    const applied = { tracks: 300, changes: 0, notices: [], written: [] }
    expect(appliedResult(tr, { ...applied, rest: 'read-only' }).notices).toEqual([
      {
        key: 'refused',
        tone: 'bad',
        text: 'Some changes not saved to rekordbox',
        why: 'Done in rekordbox · 300 tracks',
        rows: [],
      },
    ])
    expect(
      appliedResult(tr, { ...applied, tracks: 0, changes: 2, rest: 'write-failed' }).notices[0]
        .why,
    ).toBe('Done in rekordbox · 2 changes')
  })

  // The hold says that the last write is not known. The ones before it are in, and how many is
  // what the DJ looks for before choosing the copy to go back to.
  it('says what went in before the write that left rekordbox on hold', () => {
    const applied = { tracks: 300, changes: 0, notices: [], written: [] }
    expect(appliedResult(tr, { ...applied, rest: 'write-unknown' })).toEqual({
      onHold: 'rekordbox changes on hold',
      notices: [
        {
          key: 'refused',
          tone: 'bad',
          text: 'Some changes not saved to rekordbox',
          why: 'Done in rekordbox · 300 tracks',
          rows: [],
        },
      ],
    })
  })

  // A later write that goes well settles the refusal, and the tracks left out are still out.
  it('keeps what a failed batch left out apart from its refusal', () => {
    const notices = appliedResult(tr, {
      tracks: 300,
      changes: 0,
      notices: [{ code: 'cues-changed', track: 'Tengo' }],
      written: [],
      rest: 'write-failed',
    }).notices
    expect(notices.map((n) => [n.tone, n.rows.length])).toEqual([
      ['bad', 0],
      ['warn', 1],
    ])
  })

  // Its queue goes on hold, and the pill says what to do there.
  it('leaves a write rekordbox could neither save nor undo to the hold of its queue', () => {
    expect(appliedResult(tr, { refused: 'write-unknown' })).toEqual({
      onHold: 'rekordbox changes on hold',
      notices: [],
    })
  })

  it('reports a write that failed on close as an error instead of staying quiet', () => {
    expect(refusal('write-failed')).toMatchObject({
      tone: 'bad',
      text: 'Changes not saved to rekordbox',
      why: 'Its library is as it was',
    })
  })

  it('tells a library Surco cannot read from one it cannot write, since each is fixed apart', () => {
    expect(refusal('unreadable', ENGINE_QUEUE_WORDS).why).toBe(
      "Surco can't read its library right now",
    )
    expect(refusal('read-only', TRAKTOR_QUEUE_WORDS)).toMatchObject({
      text: 'Changes not saved to Traktor',
      why: 'Its library is read-only',
    })
  })

  // The menu says it in its place. Kept as a failure, it would stay there once the change is in.
  it('takes a program opened in the middle for a wait and not for a failure', () => {
    const applied = { tracks: 3, changes: 0, notices: [], written: [] }
    for (const reason of ['rekordbox-running', 'cancelled'] as const) {
      expect(appliedResult(tr, { refused: reason }).notices).toEqual([])
      expect(appliedResult(tr, { ...applied, rest: reason })).toEqual({
        done: 'Done in rekordbox · 3 tracks',
        notices: [],
      })
    }
  })

  it('names the cue notices so a marking rekordbox won over is never lost in silence', () => {
    expect(rows([{ code: 'cues-changed', track: 'Tengo' }])).toEqual([
      { title: 'Cues of 1 track not saved', sub: 'Changed in rekordbox. Mark them again · Tengo' },
    ])
    expect(rows([{ code: 'cues-too-many', track: 'Tengo' }])?.[0].sub).toBe(
      'More than 8 hot cues. Remove a mark · Tengo',
    )
    expect(rows([{ code: 'cues-invalid', track: 'Tengo' }])?.[0].sub).toBe(
      'Surco could not read them as cues · Tengo',
    )
    expect(rows([{ code: 'cues-write-failed', track: 'Tengo' }])?.[0].sub).toBe(
      'Surco could not write the file · Tengo',
    )
    expect(partText(tr, { kind: 'cues' })).toBe('cues')
  })

  it('says nothing when nothing landed and nothing was kept', () => {
    expect(appliedResult(tr, { tracks: 0, changes: 0, notices: [], written: [] })).toEqual({
      done: '',
      notices: [],
    })
  })
})

describe('Engine DJ queue text', () => {
  it('says the tracks wait for Engine DJ to close, not rekordbox', () => {
    expect(pillText(tr, { tracks: 2, changes: 0, items: [] }, ENGINE_QUEUE_WORDS)).toBe(
      '2 tracks wait for you to close Engine DJ',
    )
  })

  it('counts every CALL Engine DJ did not keep across the tracks, under the line of what landed', () => {
    expect(
      appliedResult(
        tr,
        {
          tracks: 2,
          changes: 0,
          notices: [
            { code: 'cues-calls-dropped', track: 'Tengo', calls: [4000, 72500] },
            { code: 'cues-calls-dropped', track: 'Pray', calls: [9000] },
          ],
          written: [],
        },
        ENGINE_QUEUE_WORDS,
      ).notices[0],
    ).toMatchObject({
      text: 'Done in Engine DJ · 2 tracks',
      rows: [{ title: '3 CALLs not saved', sub: 'Engine DJ only keeps hot cues · Tengo, Pray' }],
    })
  })

  it('says the cues changed in Engine DJ when a save was refused for it', () => {
    expect(rows([{ code: 'cues-changed', track: 'Tengo' }], ENGINE_QUEUE_WORDS)?.[0].sub).toBe(
      'Changed in Engine DJ. Mark them again · Tengo',
    )
  })
})

describe('Traktor queue text', () => {
  it('says the tracks wait for Traktor to close', () => {
    expect(pillText(tr, { tracks: 2, changes: 0, items: [] }, TRAKTOR_QUEUE_WORDS)).toBe(
      '2 tracks wait for you to close Traktor',
    )
  })

  it('names the track whose cue H did not fit on Traktor’s buttons', () => {
    expect(
      rows([{ code: 'cues-slot-dropped', track: 'Tengo' }], TRAKTOR_QUEUE_WORDS)?.[0],
    ).toMatchObject({
      title: 'Cue H of 1 track not saved',
      sub: "Traktor has 7 buttons for Surco's cues · Tengo",
    })
  })

  it('says a playlist changed in Traktor when an edit was refused for it', () => {
    expect(
      rows([{ code: 'edit-changed', playlist: 'Friday' }], TRAKTOR_QUEUE_WORDS)?.[0],
    ).toMatchObject({ title: 'Friday not changed', sub: 'It changed in Traktor' })
  })

  // Only a playlist the DJ changed meanwhile is said to have changed; a refusal for any other
  // reason must not send him looking for an edit he never made.
  it('says a playlist could not be written when Engine refused it for another reason', () => {
    expect(
      rows([{ code: 'edit-refused', playlist: 'Sets' }], ENGINE_QUEUE_WORDS)?.[0],
    ).toMatchObject({ title: 'Sets not changed', sub: "Couldn't write to Engine DJ" })
  })

  it('speaks of changes, not only cues, now that playlists wait in the same queue', () => {
    expect(tr(TRAKTOR_QUEUE_WORDS.discardConfirm)).toBe(
      'Discard what is waiting? Your Traktor playlists and cues stay as Traktor has them',
    )
    expect(
      appliedResult(tr, { refused: 'write-failed' }, TRAKTOR_QUEUE_WORDS).notices[0].text,
    ).toBe('Changes not saved to Traktor')
  })

  it('says the cues changed in Traktor when a save was refused for it', () => {
    expect(rows([{ code: 'cues-changed', track: 'Tengo' }], TRAKTOR_QUEUE_WORDS)?.[0].sub).toBe(
      'Changed in Traktor. Mark them again · Tengo',
    )
  })
})

describe('playlist notices from the Traktor and Engine DJ queues', () => {
  it('name the app that holds the playlists, never rekordbox', () => {
    const subs = (words: QueueWords) =>
      rows(
        [
          { code: 'playlist-changed', track: 'Tengo', playlist: 'Friday' },
          { code: 'playlist-gone', track: 'Tengo', playlist: 'House' },
          { code: 'not-in-library', track: 'Tengo' },
        ],
        words,
      )?.map((r) => r.sub)
    expect(subs(TRAKTOR_QUEUE_WORDS)).toEqual([
      'It changed in Traktor · Tengo',
      'It is no longer in Traktor · Tengo',
      'Playlists not changed · Tengo',
    ])
    expect(subs(ENGINE_QUEUE_WORDS)?.[1]).toBe('It is no longer in Engine DJ · Tengo')
    expect(rows([{ code: 'not-in-library', track: 'Tengo' }], ENGINE_QUEUE_WORDS)?.[0].title).toBe(
      '1 track no longer in Engine DJ',
    )
  })
})

describe('Serato queue text', () => {
  it('sends the DJ to the Serato backups before opening Serato when a write could be neither saved nor undone, never saying the files are intact', () => {
    const backups =
      "Couldn't save the changes or undo them, so the library may have changed. Before opening Serato, restore the crates from the most recent copy in the serato-backups folder in Surco's data"
    expect(tr(SERATO_QUEUE_WORDS.halted)).toBe(backups)
    expect(unknown(SERATO_QUEUE_WORDS)).toBe(backups)
    expect(appliedResult(tr, { refused: 'write-failed' }, SERATO_QUEUE_WORDS).notices[0].text).toBe(
      'Changes not saved to Serato',
    )
  })

  it('names what happens to each track in Serato words, library and crates', () => {
    expect(partText(tr, { kind: 'collection' }, SERATO_QUEUE_WORDS)).toBe('added to the library')
    expect(partText(tr, { kind: 'playlists', names: [] }, SERATO_QUEUE_WORDS)).toBe(
      'out of its crates',
    )
    expect(partText(tr, { kind: 'playlists', names: ['Gig'] }, SERATO_QUEUE_WORDS)).toBe('to Gig')
    expect(partText(tr, { kind: 'collection' }, TRAKTOR_QUEUE_WORDS)).toBe(
      'added to the collection',
    )
  })

  it('words the Serato backups warning in every language', () => {
    expect(es.seratoQueue.writeUnknown).toBe(
      'No se pudieron guardar los cambios ni deshacerlos, así que la biblioteca puede haber cambiado. Antes de abrir Serato, recupera los crates de la copia más reciente en la carpeta serato-backups de los datos de Surco',
    )
    for (const locale of [en, es, de, fr, ja, ptBR, ca, itIT]) {
      expect(locale.seratoQueue.writeUnknown).toContain('serato-backups')
      expect(locale.seratoQueue.writeUnknown).not.toMatch(/—|: /)
    }
  })

  it('says the tracks wait for Serato to close', () => {
    expect(pillText(tr, { tracks: 2, changes: 0, items: [] }, SERATO_QUEUE_WORDS)).toBe(
      '2 tracks wait for you to close Serato',
    )
  })

  it('says what landed in Serato and which CALLs it did not keep', () => {
    expect(
      appliedResult(
        tr,
        {
          tracks: 1,
          changes: 0,
          notices: [{ code: 'cues-calls-dropped', track: 'Tengo', calls: [4000] }],
          written: [],
        },
        SERATO_QUEUE_WORDS,
      ).notices[0],
    ).toMatchObject({
      text: 'Done in Serato · 1 track',
      rows: [{ title: '1 CALL not saved', sub: 'Serato only keeps hot cues · Tengo' }],
    })
  })

  it('says a converted track stayed out of a crate that lives on another drive', () => {
    expect(
      rows([{ code: 'other-volume', track: 'Tengo', playlist: 'Gig' }], SERATO_QUEUE_WORDS)?.[0],
    ).toMatchObject({ title: '1 track not added to Gig', sub: 'On another drive · Tengo' })
  })
  it('names Serato, never rekordbox, in every notice about a converted track the Serato queue gives', () => {
    const notices: RekordboxQueueNotice[] = [
      { code: 'not-added', track: 'Tengo' },
      { code: 'playlist-changed', track: 'Tengo', playlist: 'Gig' },
      { code: 'playlist-gone', track: 'Tengo', playlist: 'Gig' },
      { code: 'other-volume', track: 'Tengo', playlist: 'Gig' },
      { code: 'source-in-serato', track: 'Tengo', playlist: 'Gig' },
      { code: 'tags-not-in-library', track: 'Tengo' },
      { code: 'tags-changed', track: 'Tengo' },
    ]
    for (const [lng, bundle] of Object.entries(LOCALES)) {
      const t = fixedT(lng, bundle)
      for (const notice of notices) {
        const r = rows([notice], SERATO_QUEUE_WORDS, t)?.[0]
        const text = `${r?.title} ${r?.sub}`
        if (notice.code !== 'other-volume')
          expect(text, `${lng} ${notice.code}`).toContain('Serato')
        expect(text, `${lng} ${notice.code}`).not.toMatch(/rekordbox/i)
      }
    }
  })

  it('says a review tag change left a track Serato no longer has, without talking about crates', () => {
    expect(
      rows([{ code: 'tags-not-in-library', track: 'Tengo' }], SERATO_QUEUE_WORDS)?.[0],
    ).toMatchObject({ title: '1 track no longer in Serato', sub: 'Tags not changed · Tengo' })
    expect(
      rows(
        [{ code: 'tags-not-in-library', track: 'Tengo' }],
        SERATO_QUEUE_WORDS,
        fixedT('es', es),
      )?.[0],
    ).toMatchObject({ title: '1 pista ya no está en Serato', sub: 'Etiquetas sin cambiar · Tengo' })
  })

  it('says a review tag change left a track the user changed in Serato meanwhile', () => {
    expect(rows([{ code: 'tags-changed', track: 'Tengo' }], SERATO_QUEUE_WORDS)?.[0]).toMatchObject(
      {
        title: 'Tags of 1 track not changed',
        sub: 'Changed in Serato · Tengo',
      },
    )
  })

  // The file reads fine: what is missing is a library on its disk, and that is what the row
  // must say, in every program's queue and every language.
  it('says a track was not added because the program does not know its disk yet', () => {
    expect(rows([{ code: 'disk-unknown', track: 'Tengo' }], SERATO_QUEUE_WORDS)?.[0]).toMatchObject(
      {
        title: '1 track not added to Serato',
        sub: "Serato doesn't know that drive yet · Tengo",
      },
    )
    expect(
      rows(
        [{ code: 'disk-unknown', track: 'Tengo' }],
        VIRTUALDJ_QUEUE_WORDS,
        fixedT('es', es),
      )?.[0],
    ).toMatchObject({
      title: '1 pista no se añadió a VirtualDJ',
      sub: 'VirtualDJ aún no conoce ese disco · Tengo',
    })
    for (const [lng, bundle] of Object.entries(LOCALES)) {
      const r = rows(
        [{ code: 'disk-unknown', track: 'Tengo' }],
        SERATO_QUEUE_WORDS,
        fixedT(lng, bundle),
      )?.[0]
      expect(r?.sub, lng).toContain('Serato')
      expect(r?.sub, lng).not.toContain('queueNotice')
    }
  })

  it('says a track was not added because Surco cannot write on its disk', () => {
    expect(
      rows([{ code: 'disk-read-only', track: 'Tengo' }], SERATO_QUEUE_WORDS)?.[0],
    ).toMatchObject({
      title: '1 track not added to Serato',
      sub: "Surco can't write to that drive · Tengo",
    })
    for (const [lng, bundle] of Object.entries(LOCALES)) {
      const r = rows(
        [{ code: 'disk-read-only', track: 'Tengo' }],
        VIRTUALDJ_QUEUE_WORDS,
        fixedT(lng, bundle),
      )?.[0]
      expect(r?.sub, lng).not.toBe('Tengo')
      expect(r?.sub, lng).not.toContain('queueNotice')
    }
  })

  it('says a track was not added because it is on a network path', () => {
    expect(
      rows([{ code: 'network-path', track: 'Tengo' }], VIRTUALDJ_QUEUE_WORDS)?.[0],
    ).toMatchObject({
      title: '1 track not added to VirtualDJ',
      sub: "It's on a network path Surco can't write to VirtualDJ yet · Tengo",
    })
  })

  it('says a track was not added because its drive did not answer', () => {
    expect(
      rows([{ code: 'disk-not-answering', track: 'Tengo' }], VIRTUALDJ_QUEUE_WORDS)?.[0],
    ).toMatchObject({
      title: '1 track not added to VirtualDJ',
      sub: "That drive isn't answering · Tengo",
    })
  })

  it('says a track was not added to Serato for its format', () => {
    expect(
      rows([{ code: 'format-refused', track: 'Tengo' }], SERATO_QUEUE_WORDS)?.[0],
    ).toMatchObject({
      title: '1 track not added to Serato',
      sub: "Serato doesn't take that format · Tengo",
    })
  })

  it('says a track was not written when the database cannot take it', () => {
    expect(
      rows([{ code: 'library-unwritable', track: 'Tengo' }], VIRTUALDJ_QUEUE_WORDS)?.[0],
    ).toMatchObject({
      title: '1 track not added to VirtualDJ',
      sub: "Couldn't write to VirtualDJ · Tengo",
    })
  })

  it('says only that a track was not added to Serato, since Serato gives no reason', () => {
    expect(rows([{ code: 'not-added', track: 'Tengo' }], SERATO_QUEUE_WORDS)?.[0]).toMatchObject({
      title: '1 track not added to Serato',
      sub: 'Tengo',
    })
  })

  it('says a converted track whose original Serato keeps stays out of the crate the user chose', () => {
    expect(
      rows(
        [{ code: 'source-in-serato', track: 'Tengo', playlist: 'Gig' }],
        SERATO_QUEUE_WORDS,
        fixedT('es', es),
      )?.[0],
    ).toMatchObject({
      title: '1 pista no se añadió a Gig',
      sub: 'Serato se queda el archivo original · Tengo',
    })
  })

  it('says why Surco left a track whose older Serato cues say something else, and how to clear it', () => {
    expect(rows([{ code: 'cues-old-block', track: 'Tengo' }], SERATO_QUEUE_WORDS)?.[0].sub).toBe(
      'Serato keeps an older copy. Move a cue there and save again · Tengo',
    )
  })

  it('says a queued crate edit that Serato changed under it in Serato words, not rekordbox', () => {
    expect(rows([{ code: 'edit-changed', playlist: 'Friday' }], SERATO_QUEUE_WORDS)?.[0].sub).toBe(
      'It changed in Serato',
    )
  })

  it('speaks of Serato alone in anything the Serato queue can say', () => {
    const queueLines = [
      tr(SERATO_QUEUE_WORDS.discardConfirm),
      appliedResult(tr, { refused: 'write-failed' }, SERATO_QUEUE_WORDS).notices[0].text,
      tr(SERATO_QUEUE_WORDS.halted),
      pillText(tr, { tracks: 1, changes: 0, items: [], halted: true }, SERATO_QUEUE_WORDS),
      pillText(tr, { tracks: 1, changes: 0, items: [], unplugged: true }, SERATO_QUEUE_WORDS),
      pillText(tr, { tracks: 0, changes: 0, items: [], elsewhere: 1 }, SERATO_QUEUE_WORDS),
      tr(SERATO_QUEUE_WORDS.elsewhere, { count: 1 }),
    ]
    for (const line of queueLines) expect(line).toMatch(/Serato/)
    const trackLines = (
      rows(
        (['cues-write-failed', 'cues-invalid', 'cues-too-many', 'cues-changed'] as const).map(
          (code) => ({ code, track: 'Tengo' }),
        ),
        SERATO_QUEUE_WORDS,
      ) ?? []
    ).map((r) => `${r.title} ${r.sub}`)
    for (const line of [...queueLines, ...trackLines])
      expect(line).not.toMatch(/rekordbox|Engine DJ|Traktor/)
  })
})

describe('VirtualDJ queue text', () => {
  it('sends the DJ to the VirtualDJ backups before opening VirtualDJ when a write could be neither saved nor undone', () => {
    const backups =
      "Couldn't save the changes or undo them, so the library may have changed. Before opening VirtualDJ, restore database.xml from the most recent copy in the virtualdj-backups folder in Surco's data"
    expect(tr(VIRTUALDJ_QUEUE_WORDS.halted)).toBe(backups)
    expect(unknown(VIRTUALDJ_QUEUE_WORDS)).toBe(backups)
    expect(
      appliedResult(tr, { refused: 'write-failed' }, VIRTUALDJ_QUEUE_WORDS).notices[0].text,
    ).toBe('Changes not saved to VirtualDJ')
  })

  it('says in VirtualDJ’s words that a CALL was not saved and that cues changed there', () => {
    expect(
      rows(
        [{ code: 'cues-calls-dropped', track: 'Pray', calls: [90000] }],
        VIRTUALDJ_QUEUE_WORDS,
      )?.[0],
    ).toMatchObject({ title: '1 CALL not saved', sub: 'VirtualDJ only keeps hot cues · Pray' })
    expect(rows([{ code: 'cues-changed', track: 'Pray' }], VIRTUALDJ_QUEUE_WORDS)?.[0].sub).toBe(
      'Changed in VirtualDJ. Mark them again · Pray',
    )
  })

  it('never tells the DJ to close VirtualDJ for saves that wait for another or a missing VirtualDJ library, since closing it would not write them', () => {
    const waiting = { tracks: 2, changes: 0, items: [] }
    expect(pillText(tr, { ...waiting, unplugged: true }, VIRTUALDJ_QUEUE_WORDS)).toBe(
      '2 tracks wait until Surco finds the VirtualDJ library',
    )
    expect(pillText(tr, { ...waiting, tracks: 0, elsewhere: 3 }, VIRTUALDJ_QUEUE_WORDS)).toBe(
      '3 waiting for another VirtualDJ library',
    )
    expect(tr(VIRTUALDJ_QUEUE_WORDS.elsewhere, { count: 3 })).toBe(
      '3 changes wait for another VirtualDJ library. They will be applied when you go back to it',
    )
  })

  it('says in VirtualDJ’s words what became of a converted track and its lists', () => {
    const say = (notice: RekordboxQueueNotice) => {
      const r = rows([notice], VIRTUALDJ_QUEUE_WORDS)?.[0]
      return `${r?.title} | ${r?.sub}`
    }
    expect(say({ code: 'not-added', track: 'Pray' })).toBe('1 track not added to VirtualDJ | Pray')
    expect(say({ code: 'playlist-changed', track: 'Pray', playlist: 'Sets' })).toBe(
      '1 track not changed in Sets | It changed in VirtualDJ · Pray',
    )
    expect(say({ code: 'playlist-gone', track: 'Pray', playlist: 'Sets' })).toBe(
      '1 track not added to Sets | It is no longer in VirtualDJ · Pray',
    )
    expect(say({ code: 'source-in-virtualdj', track: 'Pray', playlist: 'Sets' })).toBe(
      '1 track not added to Sets | VirtualDJ keeps the original file · Pray',
    )
    expect(say({ code: 'tags-not-in-library', track: 'Pray' })).toBe(
      '1 track no longer in VirtualDJ | Tags not changed · Pray',
    )
    expect(say({ code: 'tags-changed', track: 'Pray' })).toBe(
      'Tags of 1 track not changed | Changed in VirtualDJ · Pray',
    )
    expect(say({ code: 'repoint-other-volume', track: 'Pray.aiff' })).toBe(
      '1 track kept on the original file | On another drive · Pray.aiff',
    )
    expect(say({ code: 'repoint-song-taken', track: 'Pray.aiff' })).toBe(
      '1 track kept on the original file | VirtualDJ already has a song for it · Pray.aiff',
    )
    expect(say({ code: 'repoint-unwritable', track: 'Pray.aiff' })).toBe(
      '1 track kept on the original file | VirtualDJ cannot take its length · Pray.aiff',
    )
    expect(say({ code: 'repoint-song-taken-gone', track: 'Pray.aiff' })).toBe(
      '1 old song points to a missing file | VirtualDJ already had a song for it · Pray.aiff',
    )
    expect(partText(tr, { kind: 'collection' }, VIRTUALDJ_QUEUE_WORDS)).toBe('added to the library')
    expect(partText(tr, { kind: 'playlists', names: [] }, VIRTUALDJ_QUEUE_WORDS)).toBe(
      'out of its lists',
    )
  })

  it('says a track is gone from VirtualDJ when its song is not in the database', () => {
    expect(
      rows([{ code: 'not-in-library', track: 'Pray' }], VIRTUALDJ_QUEUE_WORDS)?.[0],
    ).toMatchObject({ title: '1 track no longer in VirtualDJ', sub: 'Cues not saved · Pray' })
  })

  it('words the VirtualDJ backups warning in every language', () => {
    for (const locale of [en, es, de, fr, ja, ptBR, ca, itIT]) {
      expect(locale.virtualdjQueue.writeUnknown).toContain('virtualdj-backups')
      expect(locale.virtualdjQueue.writeUnknown).toContain('database.xml')
      expect(locale.virtualdjQueue.writeUnknown).not.toMatch(/—|: /)
    }
  })
})

describe('what a conversion could not point at the new files', () => {
  it('says why the whole library was left alone, in the name of its program', () => {
    const blocked = { blocked: 'backup-failed' as const, ambiguous: [] }
    expect(issueNotices(tr, blocked, ENGINE_QUEUE_WORDS)).toMatchObject([
      { tone: 'bad', text: 'Engine DJ was not updated', why: "Surco couldn't back it up first" },
    ])
    expect(issueNotices(tr, blocked, REKORDBOX_QUEUE_WORDS)[0].text).toBe(
      'rekordbox was not updated',
    )
  })

  // The program still plays the old file, so the DJ has to know which one.
  it('names every track left on its old file, each reason in its own notice', () => {
    const notices = issueNotices(
      tr,
      { ambiguous: ['/m/Tengo.aiff', 'C:\\m\\Pray.aiff'], turnedDown: ['/m/Oxia.aiff'] },
      ENGINE_QUEUE_WORDS,
    )
    expect(notices.map((n) => n.rows)).toEqual([
      [
        {
          title: '1 track kept on the original file',
          sub: "Couldn't write to Engine DJ · Oxia.aiff",
        },
      ],
      [
        {
          title: '2 tracks kept on the original file',
          sub: 'Twice in Engine DJ · Tengo.aiff, Pray.aiff',
        },
      ],
    ])
  })

  it('has a reason in every language for each way a library can be left alone', () => {
    for (const [lng, bundle] of Object.entries(LOCALES))
      for (const blocked of ['read-only', 'unreadable', 'write-failed', 'backup-failed'] as const) {
        const [notice] = issueNotices(
          fixedT(lng, bundle),
          { blocked, ambiguous: [] },
          REKORDBOX_QUEUE_WORDS,
        )
        expect(notice.why, `${lng} ${blocked}`).not.toMatch(/^queueNotice/)
        expect(notice.text, `${lng} ${blocked}`).toContain('rekordbox')
      }
  })
})
