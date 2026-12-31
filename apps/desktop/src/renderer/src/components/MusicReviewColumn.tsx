import { useQueryClient } from '@tanstack/react-query'
import type React from 'react'
import {
  createContext,
  useCallback,
  useContext,
  useDeferredValue,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { LIBRARY_PROGRAMS } from '../../../shared/djProgram'
import type { ReviewedFileUpdate } from '../../../shared/types'
import {
  type MusicReview as Review,
  type ReviewFilter,
  useMusicReview,
} from '../hooks/useMusicReview'
import { rereadTrackFileQueries } from '../hooks/useTrackCues'
import type { ReviewSource } from '../lib/reviewSource'
import { SOURCE_PROGRAMS } from '../lib/sourcePrograms'
import {
  MusicReview,
  MusicReviewAction,
  MusicReviewProgress,
  ReviewDialogSlot,
  type ReviewSort,
  type VisibleGroups,
  visibleGroups,
  visibleKeys,
} from './MusicReview'
import { MusicReviewDetail, type ReviewSync } from './MusicReviewDetail'

interface Shared {
  review: Review
  selectedKey: string | null
  select: (key: string) => void
  search: string
  setSearch: (value: string) => void
  sort: ReviewSort
  setSort: (sort: ReviewSort) => void
  confirming: boolean
  setConfirming: (open: boolean) => void
  visible: VisibleGroups
}

const ReviewContext = createContext<Shared | null>(null)

// When the selected group leaves the list (ignored, applied or filtered out) the user
// keeps their place: the group that followed it, or the one before when it was last.
function useSelection(review: Review | null, search: string, sort: ReviewSort) {
  const [picked, select] = useState<string | null>(null)
  const seen = useRef<string[]>([])
  const members = useRef(new Map<string, string[]>())
  // Filtering folds every name in the review, so it runs once per search (deferred, so
  // typing stays responsive on a big library) and the column reads the same result.
  const query = useDeferredValue(search)
  const visible = useMemo(
    () =>
      review
        ? visibleGroups(review, query, sort)
        : { spelling: [], duplicates: [], damage: [], incomplete: [] },
    [review, query, sort],
  )
  const keys = useMemo(() => visibleKeys(visible), [visible])
  let selectedKey: string | null = keys[0] ?? null
  if (picked !== null && keys.includes(picked)) selectedKey = picked
  else if (picked !== null) {
    const at = seen.current.indexOf(picked)
    const live = new Set(keys)
    // The audio joined another copy to the open group, which goes on under a new key: the
    // card must not change to another track under a click.
    const ids = members.current.get(picked)
    const joined =
      ids &&
      visible.duplicates.find((c) => c.group.byAudio && ids.every((id) => c.group.ids.includes(id)))
    const after = seen.current.slice(at + 1).find((k) => live.has(k))
    const before = seen.current
      .slice(0, Math.max(at, 0))
      .reverse()
      .find((k) => live.has(k))
    if (at >= 0) selectedKey = joined?.group.key ?? after ?? before ?? selectedKey
  }
  useEffect(() => {
    seen.current = keys
    members.current = new Map(visible.duplicates.map((c) => [c.group.key, c.group.ids]))
    if (review && selectedKey !== picked) select(selectedKey)
    if (!review && picked !== null) select(null)
  })
  return { selectedKey, select, visible }
}

export function useReviewSelection(review: Review, search: string, sort: ReviewSort) {
  return useSelection(review, search, sort)
}

interface Options {
  filter: ReviewFilter
  source?: ReviewSource
  ignored: string[]
  saveIgnored: (change: (saved: string[]) => string[]) => void
  onFilesChanged: (updates: ReviewedFileUpdate[]) => void
  genreSeparator?: string
  isBusy?: () => boolean
}

function Owner({
  onChange,
  filter,
  ...options
}: Options & { onChange: (r: Review | null) => void }) {
  const client = useQueryClient()
  // A DJ tab open beside the review shows its playlists as they were read before: the
  // removed copy stayed listed until the window took back focus, as after any other write.
  const onLibrariesRepointed = useCallback(() => {
    rereadTrackFileQueries(client)
    void client.invalidateQueries({ queryKey: ['source-tree'] })
    void client.invalidateQueries({ queryKey: ['source-playlist'] })
    for (const program of LIBRARY_PROGRAMS)
      void client.invalidateQueries({ queryKey: [SOURCE_PROGRAMS[program].membershipKey] })
  }, [client])
  const review = useMusicReview({ initialFilter: filter, ...options, onLibrariesRepointed })
  const { setFilter } = review
  useEffect(() => setFilter(filter), [filter, setFilter])
  useLayoutEffect(() => onChange(review), [review, onChange])
  useLayoutEffect(() => () => onChange(null), [onChange])
  return null
}

function Gate({
  review,
  kind,
  children,
}: {
  review: Review | null
  kind: string
  children: React.ReactNode
}) {
  const [search, setSearch] = useState('')
  const [sort, setSort] = useState<ReviewSort>('default')
  const [confirming, setConfirming] = useState(false)
  const { selectedKey, select, visible } = useSelection(review, search, sort)
  // Switching to the other review swaps the Owner in one commit, so the review is never
  // null in between: the kind has to start the reset too.
  const scope = review === null ? null : kind
  const [seen, setSeen] = useState(scope)
  if (scope !== seen) {
    setSeen(scope)
    if (scope === null || seen !== null) {
      setSearch('')
      setSort('default')
      setConfirming(false)
    }
  }
  return (
    <ReviewContext.Provider
      value={
        review && {
          review,
          selectedKey,
          select,
          search,
          setSearch,
          sort,
          setSort,
          confirming,
          setConfirming,
          visible,
        }
      }
    >
      {children}
    </ReviewContext.Provider>
  )
}

// The list column and the main pane both show the review, so one hook instance has to
// sit above them. It lives in a sibling that reports up instead of wrapping the panes:
// wrapping only while open would remount the player and everything else in them.
export function MusicReviewProvider({
  open,
  applyingRef,
  children,
  ...options
}: Options & {
  open: boolean
  applyingRef: React.RefObject<boolean>
  children: React.ReactNode
}) {
  const [review, setReview] = useState<Review | null>(null)
  const [slot, setSlot] = useState<HTMLElement | null>(null)
  const kind = options.source?.kind ?? 'music'
  const applying = open && review?.status === 'applying'
  // A ref and not state: App only asks when a playlist is picked, and has nothing to redraw.
  useLayoutEffect(() => {
    applyingRef.current = applying
  }, [applyingRef, applying])
  return (
    <>
      {open && <Owner key={kind} {...options} onChange={setReview} />}
      <Gate review={open ? review : null} kind={kind}>
        <ReviewDialogSlot.Provider value={slot}>{children}</ReviewDialogSlot.Provider>
      </Gate>
      <div ref={setSlot} />
    </>
  )
}

export function MusicReviewColumn({
  onClose,
  busy,
  scopeName,
}: {
  onClose: () => void
  busy: boolean
  scopeName?: string
}) {
  const shared = useContext(ReviewContext)
  if (!shared) return null
  return (
    <MusicReview
      review={shared.review}
      visible={shared.visible}
      selectedKey={shared.selectedKey}
      onSelect={shared.select}
      onClose={onClose}
      busy={busy}
      search={shared.search}
      onSearch={shared.setSearch}
      sort={shared.sort}
      onSort={shared.setSort}
      confirming={shared.confirming}
      onConfirming={shared.setConfirming}
      scopeName={scopeName}
    />
  )
}

export function MusicReviewDetailPane({
  sync,
  onClose,
  onOpenTrack,
}: {
  sync: ReviewSync
  onClose: () => void
  onOpenTrack: (rowId: string) => void
}) {
  const shared = useContext(ReviewContext)
  if (!shared) return <section data-testid="music-review-detail" className="h-full" />
  return (
    <MusicReviewDetail
      review={shared.review}
      selectedKey={shared.selectedKey}
      sync={sync}
      onClose={onClose}
      onOpenTrack={onOpenTrack}
    />
  )
}

export function MusicReviewToolbarAction({ busy }: { busy: boolean }) {
  const shared = useContext(ReviewContext)
  if (!shared) return null
  // Keyed on the review in hand, not the one asked for: the context still holds the old
  // review for a render after the switch, and Apply's shown state and width are its own.
  return (
    <MusicReviewAction
      key={shared.review.kind}
      review={shared.review}
      busy={busy}
      onConfirm={() => shared.setConfirming(true)}
    />
  )
}

export function MusicReviewTopProgress({ fallback }: { fallback: React.ReactNode }) {
  const shared = useContext(ReviewContext)
  return shared ? <MusicReviewProgress review={shared.review} fallback={fallback} /> : fallback
}
