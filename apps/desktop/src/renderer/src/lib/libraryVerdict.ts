import type { LibraryVerdict } from '../components/LibrarySection'
import type { CopyReach } from '../hooks/useCopyReach'
import type { CopyVerdictState } from '../hooks/useCopyVerdicts'
import type { CopyVerdict } from './bestCopy'

export function verdictState(verdict: CopyVerdict | null, measuring: boolean): LibraryVerdict {
  if (measuring) return 'measuring'
  if (!verdict) return 'unmeasurable'
  if (verdict.winner === 'a') return 'here'
  if (verdict.winner === 'b') return 'library'
  // One master that nothing measured separates is, for a DJ, the same track at the same
  // quality, whether or not the files are identical byte for byte.
  if (verdict.winner === 'tie') return verdict.sameMaster ? 'same' : 'even'
  return verdict.winner
}

export function rowVerdict(state: CopyVerdictState): LibraryVerdict {
  if (state.missing) return 'missing'
  if (state.unreadable) return 'unreadable'
  if (state.checking) return 'measuring'
  return verdictState(state.verdict, state.measuring)
}

export interface MusicRowVerdictContext {
  musicHoldsFile: boolean
  tiedCopies: number
  libraryCopyPath: string
  libraryCopyPending: boolean
  libraryCopyUnknown: boolean
  musicCopyReach: CopyReach | undefined
  libraryCopyBetter: boolean
  copyState: LibraryVerdict
}

export function musicRowVerdict({
  musicHoldsFile,
  tiedCopies,
  libraryCopyPath,
  libraryCopyPending,
  libraryCopyUnknown,
  musicCopyReach,
  libraryCopyBetter,
  copyState,
}: MusicRowVerdictContext): LibraryVerdict {
  if (musicHoldsFile) return 'thisFile'
  if (tiedCopies) return 'several'
  if (libraryCopyUnknown && !libraryCopyPath) return 'unmeasurable'
  if ((!libraryCopyPath && !libraryCopyPending) || musicCopyReach?.missing) return 'missing'
  if (musicCopyReach?.unreadable) return 'unreadable'
  if (musicCopyReach?.checking) return 'measuring'
  if (libraryCopyBetter && (copyState === 'unmeasurable' || copyState === 'measuring'))
    return 'library'
  if (libraryCopyPending && !libraryCopyPath) return 'measuring'
  return copyState
}

export function aggregateLibraryVerdict(rows: (LibraryVerdict | null)[]): LibraryVerdict | null {
  for (const verdict of [
    'library',
    'measuring',
    'here',
    'different',
    'missing',
    'unreadable',
    'unmeasurable',
    // Below what is wrong with this very track, as the bar already tells of the library.
    'unread',
    'even',
    'same',
    'thisFile',
  ] as const) {
    if (rows.includes(verdict)) return verdict
  }
  return null
}
