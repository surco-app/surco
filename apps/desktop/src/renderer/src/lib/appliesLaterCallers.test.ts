import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const RENDERER = join(__dirname, '..')
const DESKTOP = join(__dirname, '..', '..', '..', '..')

// Who can find a program open when it saves, and the test that sees what it saved waiting in the
// queue of that program.
const PROOF: Record<string, [file: string, test: string][]> = {
  'App.tsx': [
    ['src/main/rekordboxPlaylistsIpc.test.ts', 'keeps the edit queued while rekordbox is open'],
  ],
  'components/CuesBatchSection.tsx': [
    ['src/main/cuesIpc.test.ts', 'queues only the phrase count of each rekordbox track'],
  ],
  'components/CuesSection.tsx': [['src/main/cuesIpc.test.ts', 'queues the cues and applies']],
  'hooks/useCopyPlaylistEdits.ts': [
    ['src/main/traktorPlaylistEditIpc.test.ts', 'keeps an edit waiting while Traktor stays open'],
    ['src/main/enginePlaylistEditIpc.test.ts', 'reports a queued edit as waiting'],
  ],
  'hooks/useMatchingEdit.ts': [
    ['src/main/rekordboxPlaylistsIpc.test.ts', 'leaves every pair waiting when rekordbox is open'],
  ],
  'hooks/useMusicReview.ts': [
    ['src/main/seratoTagSync.test.ts', 'queues with Serato open and says it will save on close'],
  ],
  'hooks/useRekordboxEdits.ts': [
    ['src/main/rekordboxPlaylistsIpc.test.ts', 'keeps the edit queued while rekordbox is open'],
  ],
  // Apply now, over what already waits.
  'hooks/useRekordboxQueue.ts': [],
  'hooks/useSessionWrite.ts': [
    ['src/main/seratoPlaylistEditIpc.test.ts', 'says it waits while Serato is open'],
    ['src/main/virtualdjPlaylistEditIpc.test.ts', 'queues the edit while VirtualDJ is open'],
  ],
  'hooks/useTrackProcessing.ts': [
    [
      'src/scenarios/djPrograms/battery.test.tsx',
      'leaves the change waiting without asking while the program is open',
    ],
    ['src/main/verifyIpc.test.ts', 'hands rekordbox and Engine the move'],
  ],
  'lib/listReviewSource.ts': [
    ['src/main/damageRepair.test.ts', 'leaves the repair pending while Traktor stays open'],
    ['src/main/damageRepair.test.ts', 'queues the repair while Engine DJ is open'],
  ],
  'lib/saveCueDrafts.ts': [['src/main/cuesIpc.test.ts', 'queues the cues and applies']],
}

const callers = (): string[] =>
  readdirSync(RENDERER, { recursive: true, encoding: 'utf8' })
    .map((file) => file.replaceAll('\\', '/'))
    .filter((file) => /\.tsx?$/.test(file) && !/\.test\./.test(file))
    .filter((file) => file !== 'lib/appliesLater.ts')
    .filter((file) =>
      /\b(askToApply|announceAppliesLater)\(/.test(readFileSync(join(RENDERER, file), 'utf8')),
    )
    .sort()

// The pill of the queue is the only thing on screen that says a change waits. A save that waits
// with no entry there is a change the DJ takes for done.
describe('every save that waits leaves an entry in its queue', () => {
  it('has a proof for each place that can find the program open', () => {
    expect(callers()).toEqual(Object.keys(PROOF).sort())
  })

  it.each(Object.entries(PROOF))('proves it for %s', (_caller, proofs) => {
    for (const [file, test] of proofs)
      expect(readFileSync(join(DESKTOP, file), 'utf8'), file).toContain(test)
  })
})
