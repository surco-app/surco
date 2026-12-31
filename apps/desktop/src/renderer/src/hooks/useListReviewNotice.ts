import type { TFunction } from 'i18next'
import { useEffect, useRef, useState } from 'react'
import type { ImportLine } from '../lib/importNotices'
import { listReviewEntries } from '../lib/listReviewEntries'
import type { TrackItem } from '../types'
import { pendingGroups } from './useMusicReview'
import { useStableCallback } from './useStableCallback'

// Counted once the drop or the pick has handed over every path and every tag read has
// landed: a count taken mid-read misses the files still loading and is not taken again.
export function useListReviewNotice({
  importLine,
  tr,
  tracksRef,
  settled,
  reviewOpen,
  ignored,
  genreSeparator,
  openListReview,
  onSettled,
}: {
  importLine: ImportLine
  tr: TFunction
  tracksRef: { readonly current: TrackItem[] }
  settled: boolean
  reviewOpen: boolean
  ignored: () => readonly string[]
  genreSeparator: () => string | undefined
  openListReview: () => void
  onSettled: (paths: ReadonlySet<string>) => void
}) {
  const load = useRef<{ paths: Set<string>; running: number } | null>(null)
  const [handedOver, setHandedOver] = useState(0)

  // Every import begins here, the ones that offer no review too, so its message is not joined to
  // what an earlier one said.
  const startImport = useStableCallback(() => {
    if (!load.current) importLine.start()
  })

  const watchLoad = useStableCallback(async (run: () => Promise<void>): Promise<void> => {
    startImport()
    load.current ??= { paths: new Set(), running: 0 }
    const current = load.current
    current.running += 1
    try {
      await run()
    } finally {
      current.running -= 1
      if (current.running === 0 && current.paths.size === 0 && load.current === current)
        load.current = null
      setHandedOver((n) => n + 1)
    }
  })

  const onPathsAdded = useStableCallback((paths: string[]) => {
    const current = load.current
    if (!current || current.running === 0) return
    for (const path of paths) current.paths.add(path)
  })

  // biome-ignore lint/correctness/useExhaustiveDependencies: handedOver is the signal that a watched run returned; the load itself lives in a ref the effect reads.
  useEffect(() => {
    const current = load.current
    if (!current || current.running > 0 || !settled) return
    load.current = null
    onSettled(current.paths)
    if (reviewOpen) return
    const rows = tracksRef.current
    const loaded = rows.filter((t) => current.paths.has(t.inputPath)).length
    const { duplicates, spelling } = pendingGroups(
      listReviewEntries(rows).entries,
      ignored(),
      current.paths,
      genreSeparator(),
    )
    if (loaded === 0 || duplicates + spelling === 0) return
    const parts = [
      duplicates > 0 && tr('listReview.notice.duplicates', { count: duplicates }),
      spelling > 0 && tr('listReview.notice.spellings', { count: spelling }),
    ].filter((p): p is string => !!p)
    importLine.say(
      'review',
      parts.length === 2
        ? tr('listReview.notice.both', { duplicates: parts[0], spellings: parts[1] })
        : parts[0],
      { label: { key: 'listReview.notice.review' }, run: openListReview },
    )
  }, [
    handedOver,
    settled,
    reviewOpen,
    tracksRef,
    ignored,
    tr,
    importLine,
    openListReview,
    onSettled,
  ])

  return { startImport, watchLoad, onPathsAdded }
}
