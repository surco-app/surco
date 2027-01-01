import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const RENDERER = join(__dirname, '..')

// Where the window saves to a DJ program that may be open, and the row that drives that save in
// scenarios/djPrograms/waits.test.tsx. It is only a list: what each save leaves waiting is
// proved there. A new place stops here until it has its row.
const INVENTORY: Record<string, string> = {
  'App.tsx': 'a playlist edit',
  'components/CuesBatchSection.tsx': 'a comment',
  'components/CuesSection.tsx': 'cues',
  'hooks/useCopyPlaylistEdits.ts': 'a playlist ticked in the editor',
  'hooks/useMatchingEdit.ts': 'a pair',
  'hooks/useMusicReview.ts': 'reviewed tags',
  'hooks/useRekordboxEdits.ts': 'a playlist edit',
  'hooks/useSessionWrite.ts': 'a session',
  'hooks/useTrackProcessing.ts': 'a conversion',
  'lib/listReviewSource.ts': 'a repair',
  'lib/saveCueDrafts.ts': 'cues',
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

describe('inventory of the places that save to a DJ program', () => {
  it('lists each of them once', () => {
    expect(callers()).toEqual(Object.keys(INVENTORY).sort())
  })

  it('names rows that the table of saves that wait has', () => {
    const table = readFileSync(
      join(RENDERER, '..', '..', 'scenarios', 'djPrograms', 'waits.test.tsx'),
      'utf8',
    )
    for (const row of new Set(Object.values(INVENTORY))) expect(table).toContain(`['${row}', `)
  })
})
