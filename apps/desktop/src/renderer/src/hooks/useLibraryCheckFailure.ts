import { useEffect, useRef } from 'react'
import type { ActionLineStore } from '../lib/actionLine'
import type { LibrarySource } from '../lib/librarySource'

const KEY = 'library-check'

export function useLibraryCheckFailure(
  line: ActionLineStore,
  failed: boolean,
  error: string | undefined,
  source: LibrarySource,
): void {
  const errorRef = useRef(error)
  errorRef.current = error
  // A library that could not be read leaves every row without a verdict, the same blank a
  // check still loading shows; this is what tells the two apart. It goes away once a refocus
  // retries the read and it lands.
  useEffect(() => {
    if (!failed || !source) return
    line.fail({
      key: KEY,
      text: {
        key:
          source === 'engineDj' ? 'editor.libraryCheckFailedEngine' : 'editor.libraryCheckFailed',
      },
      detail: errorRef.current,
      testid: 'library-check-failed',
    })
    return () => line.settle(KEY)
  }, [failed, source, line])
}
