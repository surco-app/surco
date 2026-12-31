import {
  ChevronLeft,
  ChevronRight,
  ClipboardPaste,
  Copy,
  Download,
  ImageIcon,
  type LucideIcon,
  X,
} from 'lucide-react'
import type React from 'react'
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { Release } from '../../../shared/types'
import { useSkeletonHandoff } from '../hooks/useSkeletonHandoff'
import { useWindowFocus } from '../hooks/useWindowFocus'
import { coverSourceOf } from '../lib/coverSource'
import { imageUrlsFromDrag } from '../lib/dragImages'
import { isLowResCover } from '../lib/quality'
import { stepImageIndex } from '../lib/release'
import type { TrackItem } from '../types'
import { CoverLightbox } from './CoverLightbox'
import { GRADE_MARK } from './LoudnessReadout'
import { ModalExit } from './ModalShell'
import { Tooltip } from './Tooltip'

// One icon button in the cover's hover action bar. pointer-events-auto so it stays
// clickable even though its parent scrim lets events through to the image beneath.
function CoverActionButton({
  testid,
  label,
  icon: Icon,
  onClick,
  danger = false,
  disabled = false,
  disabledReason,
  className = '',
}: {
  testid: string
  label: string
  icon: LucideIcon
  onClick: () => void
  danger?: boolean
  disabled?: boolean
  // Why the button does nothing right now. A disabled button takes no hover, so it stays
  // focusable and inert (aria-disabled) and its tooltip says the reason instead.
  disabledReason?: string
  className?: string
}): React.JSX.Element {
  const explained = disabled && disabledReason !== undefined
  return (
    <button
      type="button"
      data-testid={testid}
      onClick={explained ? undefined : onClick}
      disabled={disabled && !explained}
      aria-disabled={explained || undefined}
      aria-label={label}
      className={`press pointer-events-auto rounded-lg p-1 text-on-scrim transition-colors ${
        disabled
          ? 'cursor-not-allowed opacity-40'
          : danger
            ? 'hover:bg-danger/80'
            : 'hover:bg-on-scrim/20'
      } ${className}`}
    >
      <Icon className="h-3.5 w-3.5" aria-hidden="true" />
      {explained ? (
        <Tooltip label={disabledReason} scope="cover" />
      ) : (
        !disabled && <Tooltip label={label} scope="cover" />
      )}
    </button>
  )
}

interface Props {
  item: TrackItem
  isMulti: boolean
  selectedTracks: TrackItem[] | undefined
  // The open release, whose images join the file's own artwork in the picker.
  release: Release | null
  // Lifted to the editor because selectTrack reads it to decide whether a release
  // should replace a low-res existing cover; the <img> onLoad reports it back up.
  coverDims: { w: number; h: number } | null
  setCoverDims: (dims: { w: number; h: number } | null) => void
  onChange: (patch: Partial<TrackItem>, opts?: { group?: string }) => void
  onApplyCoverAll?: (coverUrl: string, coverPath?: string, opts?: { group?: string }) => void
  onRemoveCoverAll?: () => void
  // An image was dropped, and one that could not be used. The form has the room to say it.
  onDropped?: () => void
  onDropFailed?: (text: string) => void
}

let stepSessions = 0

// The album artwork well: shows the current cover (with hover remove/export), a
// drop/click target when empty, a stepper through the file's image and the release's
// alternatives, and a resolution readout. In multi-select it shows the shared cover (or
// nothing when they differ) and a pick/drop stamps it onto every selected track.
export function CoverPicker({
  item,
  isMulti,
  selectedTracks,
  release,
  coverDims,
  setCoverDims,
  onChange,
  onApplyCoverAll,
  onRemoveCoverAll,
  onDropped,
  onDropFailed,
}: Props): React.JSX.Element {
  const { t: tr } = useTranslation()
  // A run of arrow presses is one undo step. The run ends when focus leaves the well or
  // the selection changes (the step would otherwise take in other tracks); another edit
  // in between already closes it, since the undo stack only joins the newest step.
  const stepSession = useRef(0)
  function stepGroup(): string {
    if (!stepSession.current) stepSession.current = ++stepSessions
    return `cover-step-${item.id}-${stepSession.current}`
  }
  // In multi-select the cover is whatever the tracks already share (or nothing, when
  // they differ); a drop/pick stamps it onto all of them instead of just the primary.
  const sharedCover =
    isMulti && selectedTracks?.every((t) => t.coverUrl === selectedTracks[0].coverUrl)
      ? selectedTracks[0].coverUrl
      : undefined
  const displayCover = isMulti ? sharedCover : item.coverUrl
  // Tracks that carry different artwork show the same empty well as tracks with none, so
  // the pick button says so: picking one replaces every track's own cover.
  const coversDiffer =
    isMulti && !!selectedTracks?.some((t) => t.coverUrl !== selectedTracks[0].coverUrl)
  const coversDifferId = useId()
  const carried = isMulti
    ? (selectedTracks ?? []).flatMap((t) => (t.coverUrl ? [t.coverUrl] : []))
    : []
  const distinctCovers = [...new Set(carried)]
  // The well is 96 px: its text is the short one, on one line, and the words are read aloud.
  const coversLabel =
    !coversDiffer || distinctCovers.length === 0
      ? null
      : distinctCovers.length > 1
        ? {
            words: tr('editor.coversDistinct', { count: distinctCovers.length }),
            short: tr('editor.coversDistinctShort', { count: distinctCovers.length }),
          }
        : {
            words: tr('editor.coversSome', {
              count: carried.length,
              total: selectedTracks?.length ?? 0,
            }),
            short: tr('editor.coversSomeShort', {
              count: carried.length,
              total: selectedTracks?.length ?? 0,
            }),
          }
  // Until the tags are read Surco doesn't know whether the file carries artwork, so the
  // well waits as a placeholder instead of inviting the user to add a cover it may have.
  // A library row is read first without its artwork, and the rest follows a second later.
  const artOnItsWay =
    !!item.metaPartial && !item.artUnreadable && !item.coverRemoved && !displayCover
  const readingTags = !isMulti && (!!item.loadingMeta || artOnItsWay)
  const handoff = useSkeletonHandoff(readingTags, true)
  const [coverDragging, setCoverDragging] = useState(false)
  const [lightboxOpen, setLightboxOpen] = useState(false)
  // The artwork the file arrived with: its embedded cover, not whatever coverUrl
  // happens to hold (a release match may have already filled it). The picker lists it
  // first so the user can step to the release's images and back; a file with no
  // embedded art contributes no slot, so only the release's images appear. Derived,
  // not captured at mount: the metadata read fills embeddedCover asynchronously, and a
  // picker opened before it lands would otherwise never grow the original's slot.
  // Matches only ever touch coverUrl, so embeddedCover always is the file's own art.
  const selection = (selectedTracks ?? []).map((t) => t.id).join('\n')
  const [sharedAtStart, setSharedAtStart] = useState({ selection, url: sharedCover })
  if (sharedAtStart.selection !== selection) setSharedAtStart({ selection, url: sharedCover })
  // biome-ignore lint/correctness/useExhaustiveDependencies: selection is the trigger to end the run, not a value read in the body.
  useEffect(() => {
    stepSession.current = 0
  }, [selection])
  const originalCover = useMemo<{ url?: string; path?: string }>(
    () => ({ url: isMulti ? sharedAtStart.url : item.embeddedCover }),
    [isMulti, sharedAtStart.url, item.embeddedCover],
  )
  const coverDragPath = useRef<string | null>(null)
  const coverInputRef = useRef<HTMLInputElement>(null)

  // startDrag needs a file on disk the instant the drag begins, so prepare the
  // processed cover whenever it changes and stash its path for onDragStart.
  const { coverUrl, coverPath, embeddedCover, inputPath } = item
  useEffect(() => {
    coverDragPath.current = null
    if (!coverUrl && !coverPath) return
    let cancelled = false
    window.api
      .prepareCoverDrag(coverSourceOf({ coverUrl, coverPath, embeddedCover, inputPath }))
      .then((path) => {
        if (!cancelled) coverDragPath.current = path
      })
      // Preparing the drag-out file is best-effort: a cover that can't be decoded — a
      // hotlink-blocked or non-image URL dragged from a browser — just leaves drag-out
      // unavailable (onDragStart no-ops on a null path). Swallow it so the failure never
      // surfaces as an unhandled rejection and the raw ffmpeg error in a red toast.
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [coverUrl, coverPath, embeddedCover, inputPath])

  // Clear the stale size when the artwork changes; onLoad fills it in again.
  // biome-ignore lint/correctness/useExhaustiveDependencies: displayCover is the trigger to reset, not a value read in the body.
  useEffect(() => setCoverDims(null), [displayCover])

  // Sets the artwork from a resolved (url, path) pair: stamps onto every selected
  // track in multi-select, otherwise just the primary.
  // The editor remounts per track, so a cover resolved after this picker unmounted (a
  // browser image still downloading when the user moved on) belongs to a track that is no
  // longer open; applying it would stamp it on whatever track is selected now.
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  function applyCover(coverUrl: string, coverPath?: string): void {
    if (!mounted.current) return
    if (isMulti) onApplyCoverAll?.(coverUrl, coverPath)
    else onChange({ coverUrl, coverPath, coverRemoved: false })
  }

  function applyImageFile(file: File | undefined): void {
    if (!file?.type.startsWith('image/')) return
    applyCover(URL.createObjectURL(file), window.api.getPathForFile(file))
  }

  // Copy/paste the artwork through the system clipboard, so a cover can be lifted off
  // one track and dropped onto another (and to/from other apps). Copy resolves the
  // source the same way export/drag-out do; paste applies the clipboard image, or
  // leaves the track untouched when the clipboard holds none.
  // The paste affordance only appears when the clipboard actually holds an image —
  // checked on mount, when the window regains focus (an image may have been copied in
  // another app), and right after our own copy.
  const [canPaste, setCanPaste] = useState(false)
  const refreshCanPaste = useCallback(() => {
    void window.api.hasClipboardImage().then(setCanPaste)
  }, [])
  useEffect(() => refreshCanPaste(), [refreshCanPaste])
  useWindowFocus((focused) => {
    if (focused) refreshCanPaste()
  })

  async function onCoverCopy(): Promise<void> {
    if (!displayCover) return
    if (await window.api.copyCoverImage(coverSourceOf(item))) setCanPaste(true)
  }
  async function onCoverPaste(): Promise<void> {
    const pasted = await window.api.pasteCoverImage()
    if (pasted) applyCover(pasted.coverUrl, pasted.coverPath)
  }

  // Cmd/Ctrl+C and Cmd/Ctrl+V act only while the cover well is hovered or holds keyboard
  // focus, so the cover's own click (which opens the lightbox) is untouched and a normal
  // copy/paste over an input elsewhere is never hijacked. The listener reads the latest
  // handlers through a ref, so it subscribes once instead of on every render.
  const hoverRef = useRef(false)
  const wellRef = useRef<HTMLDivElement>(null)
  const actionsRef = useRef({ copy: onCoverCopy, paste: onCoverPaste })
  actionsRef.current = { copy: onCoverCopy, paste: onCoverPaste }
  useEffect(() => {
    function onKey(e: KeyboardEvent): void {
      if (!(e.metaKey || e.ctrlKey)) return
      const el = document.activeElement as HTMLElement | null
      if (!hoverRef.current && !(el && wellRef.current?.contains(el))) return
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable))
        return
      const k = e.key.toLowerCase()
      if (k === 'c') {
        if (window.getSelection()?.isCollapsed === false) return
        e.preventDefault()
        void actionsRef.current.copy()
      } else if (k === 'v') {
        e.preventDefault()
        void actionsRef.current.paste()
      }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [])

  // A selection whose covers differ has no one cover to copy or export, but they can
  // all be removed at once.
  const canRemove = isMulti ? !!onRemoveCoverAll && carried.length > 0 : Boolean(displayCover)

  // Remove sits in the bar of the cover it takes away, so it unmounts under the keyboard
  // focus; once the empty well replaces the artwork, focus lands on its pick button.
  const pickRef = useRef<HTMLButtonElement>(null)
  const focusPickRef = useRef(false)
  useEffect(() => {
    if (canRemove || !focusPickRef.current) return
    focusPickRef.current = false
    pickRef.current?.focus()
  }, [canRemove])

  function onCoverRemove(): void {
    focusPickRef.current = true
    if (isMulti) onRemoveCoverAll?.()
    else onChange({ coverUrl: undefined, coverPath: undefined, coverRemoved: true })
  }

  // A single hover-revealed action bar across the well's bottom edge, instead of an icon
  // in each corner: it groups the clipboard and file actions, leaves the artwork
  // unobscured at rest, and stays legible on any cover thanks to the gradient scrim.
  // Copy/export act on the one cover shown (a selection's shared cover included); remove
  // also clears a selection's different covers, and paste works on a coverless track too,
  // so the bar shows whatever applies.
  // Paste stays in place and just disables when the clipboard has no image, so the bar
  // never shifts as an icon pops in and out.
  const ownCover = Boolean(displayCover)
  const coverActions = (
    // The scrim is decorative and lets pointer events through; only the buttons take
    // them, so the rest of the strip still passes clicks to the zoom/drag image beneath.
    <div className="pointer-events-none absolute inset-x-0 bottom-0 flex items-center rounded-b-xl bg-gradient-to-t from-scrim/75 via-scrim/40 to-transparent px-1 pt-5 pb-1 opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100">
      {ownCover && (
        <CoverActionButton
          testid="cover-copy"
          label={tr('editor.coverCopy')}
          icon={Copy}
          onClick={() => void onCoverCopy()}
        />
      )}
      <CoverActionButton
        testid="cover-paste"
        label={tr('editor.coverPaste')}
        icon={ClipboardPaste}
        onClick={() => void onCoverPaste()}
        disabled={!canPaste}
        disabledReason={tr('editor.coverPasteEmpty')}
      />
      {ownCover && (
        <CoverActionButton
          testid="cover-export"
          label={tr('editor.coverExport')}
          icon={Download}
          onClick={onCoverExport}
        />
      )}
      {canRemove && (
        <CoverActionButton
          testid="cover-remove"
          label={tr('editor.coverRemove')}
          icon={X}
          onClick={onCoverRemove}
          danger
          className="ml-auto"
        />
      )}
    </div>
  )

  // An image from a browser can take seconds, and only the last one dropped counts.
  const lastDrop = useRef(0)
  function onCoverDrop(e: React.DragEvent): void {
    e.preventDefault()
    e.stopPropagation()
    setCoverDragging(false)
    onDropped?.()
    const file = Array.from(e.dataTransfer.files).find((f) => f.type.startsWith('image/'))
    if (file) {
      lastDrop.current++
      applyImageFile(file)
      return
    }
    // An image dragged from a browser carries no file — only candidate URLs, one of which
    // may be the page the image linked to rather than the picture itself. Let main fetch
    // and validate them and hand back a CSP-safe data-URL preview (plus a local path) for
    // the first real image; a drag with no usable image leaves the artwork untouched.
    const urls = imageUrlsFromDrag(e.dataTransfer)
    if (urls.length === 0) return
    const drop = ++lastDrop.current
    const failed = (): void => {
      if (drop === lastDrop.current) onDropFailed?.(tr('errors.draggedCover'))
    }
    window.api
      .resolveDraggedCover(urls)
      .then((resolved) => {
        if (resolved) {
          if (drop === lastDrop.current) applyCover(resolved.coverUrl, resolved.coverPath)
          return
        }
        // Not an edge case: a hotlink-blocked or dead image URL is the ordinary outcome of
        // dragging from a browser. The drop highlight has already cleared by now, so saying
        // nothing makes a failed drop look exactly like a successful one — the user waits
        // for artwork that is never coming.
        failed()
      })
      .catch(failed)
  }

  // The covers the picker steps through: the file's own artwork first, then the
  // release's images (deduped), so the original sits at index 0 and Discogs'
  // alternatives are one step away — and reachable again after stepping off. In
  // multi-select the "original" is the cover the selection shared when it was made.
  const coverChoices = useMemo(() => {
    const choices: { uri: string; path?: string }[] = []
    // Track every uri already added so a release image that repeats (Discogs returns the
    // same art under a primary and its secondaries) — or that matches the file's own cover —
    // becomes one slot, not a run of identical-looking ones the stepper cycles through.
    const seen = new Set<string>()
    if (originalCover.url) {
      choices.push({ uri: originalCover.url, path: originalCover.path })
      seen.add(originalCover.url)
    }
    for (const im of release?.images ?? [])
      if (!seen.has(im.uri)) {
        choices.push({ uri: im.uri })
        seen.add(im.uri)
      }
    return choices
  }, [release, originalCover])

  // Without a cover even a single choice needs its arrow, as the only way in.
  const stepsCovers = !readingTags && coverChoices.length > (displayCover ? 1 : 0)

  // Switches the cover among the picker's choices (the original plus the release's
  // images). It only swaps the artwork, leaving the rest of the metadata untouched.
  function pickCoverImage(delta: number): void {
    const i = stepImageIndex(coverChoices, displayCover, delta)
    if (i < 0) return
    const group = { group: stepGroup() }
    if (isMulti) onApplyCoverAll?.(coverChoices[i].uri, coverChoices[i].path, group)
    else
      onChange(
        {
          coverUrl: coverChoices[i].uri,
          coverPath: coverChoices[i].path,
          coverRemoved: false,
        },
        group,
      )
  }

  function onCoverExport(): void {
    if (!item.coverUrl) return
    void window.api.exportCover({
      name: item.outputName ?? item.fileName,
      ...coverSourceOf(item),
    })
  }

  return (
    // Dragging an image is a pointer-only convenience; artwork is also set from a Discogs release.
    // biome-ignore lint/a11y/noStaticElementInteractions: drop target, not a control
    <div
      ref={wellRef}
      data-testid="cover-dropzone"
      onMouseEnter={() => {
        hoverRef.current = true
      }}
      onMouseLeave={() => {
        hoverRef.current = false
      }}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) stepSession.current = 0
      }}
      onDragOver={(e) => {
        e.preventDefault()
        e.stopPropagation()
        setCoverDragging(true)
      }}
      onDragLeave={(e) => {
        e.stopPropagation()
        // Crossing from one part of the cover to another is not leaving it.
        if (e.currentTarget.contains(e.relatedTarget as Node | null)) return
        setCoverDragging(false)
      }}
      onDrop={onCoverDrop}
      // Below 17rem the title and the artist do not fit beside the cover and go under it, so its
      // image stepper and resolution take the free room at its side.
      className="relative flex shrink-0 items-center gap-4 self-start @[17rem]:block"
    >
      <input
        ref={coverInputRef}
        type="file"
        accept="image/*"
        data-testid="cover-input"
        className="hidden"
        onChange={(e) => {
          applyImageFile(e.target.files?.[0])
          e.target.value = ''
        }}
      />
      {displayCover ? (
        <div
          {...handoff}
          data-cover-well
          className="group relative w-24 shrink-0 @[26rem]:w-28 compact:@[26rem]:w-24"
        >
          {/* The button opens the artwork big; the img inside keeps its own drag-out
              gesture (an actual drag suppresses the click, so the two don't fight). */}
          <button
            type="button"
            data-testid="cover-zoom"
            onClick={() => setLightboxOpen(true)}
            aria-label={tr('editor.coverView')}
            className="block cursor-zoom-in rounded-xl"
          >
            <img
              data-testid="cover-preview"
              src={displayCover}
              alt={tr('editor.coverAlt')}
              draggable={!isMulti}
              onLoad={(e) =>
                setCoverDims({
                  w: e.currentTarget.naturalWidth,
                  h: e.currentTarget.naturalHeight,
                })
              }
              onDragStart={(e) => {
                if (isMulti || !coverDragPath.current) return
                e.preventDefault()
                window.api.startCoverDrag(coverDragPath.current)
              }}
              className={`h-24 w-24 rounded-xl object-cover bg-[var(--color-field)] @[26rem]:h-28 @[26rem]:w-28 compact:@[26rem]:h-24 compact:@[26rem]:w-24 outline outline-1 -outline-offset-1 outline-on-scrim/10 ${
                coverDragging ? 'ring-2 ring-[var(--color-accent)]' : ''
              }`}
            />
          </button>
          {coverActions}
        </div>
      ) : readingTags ? (
        <div
          data-testid="cover-skeleton"
          aria-hidden="true"
          className="skeleton-sweep h-24 w-24 shrink-0 rounded-xl bg-[var(--color-panel-2)] @[26rem]:h-28 @[26rem]:w-28 compact:@[26rem]:h-24 compact:@[26rem]:w-24"
        />
      ) : (
        <div
          {...handoff}
          data-cover-well
          className="group relative w-24 shrink-0 @[26rem]:w-28 compact:@[26rem]:w-24"
        >
          <button
            ref={pickRef}
            type="button"
            data-testid="cover-pick"
            aria-describedby={coversDiffer ? coversDifferId : undefined}
            onClick={() => coverInputRef.current?.click()}
            aria-label={coverDragging ? tr('editor.coverDropActive') : tr('editor.coverDrop')}
            className={`flex h-24 w-24 flex-col items-center justify-center gap-1 rounded-xl bg-[var(--color-field)] p-2 text-center text-xs ${
              // Clear of the actions, which show at its foot under the pointer.
              coversLabel && !coverDragging ? '' : '@[17rem]:px-1 @[17rem]:pb-7'
            } outline outline-1 -outline-offset-1 transition-colors @[26rem]:h-28 @[26rem]:w-28 compact:@[26rem]:h-24 compact:@[26rem]:w-24 ${
              coverDragging
                ? 'text-[var(--color-accent)] outline-[var(--color-accent)]'
                : 'text-fg-faint outline-[var(--color-line)] hover:text-fg-dim'
            }`}
          >
            {/* A drag swaps what is in here under the pointer, so none of it takes the pointer: the
                swap would read as leaving the well and undo itself. */}
            {coversLabel && !coverDragging ? (
              <>
                <span
                  data-testid="cover-stack"
                  aria-hidden="true"
                  className="pointer-events-none relative h-12 w-16"
                >
                  {distinctCovers.slice(0, 3).map((uri, i) => (
                    <img
                      key={uri}
                      src={uri}
                      alt=""
                      draggable={false}
                      style={{ left: `${i * 8}px`, zIndex: 3 - i }}
                      className="absolute top-0 h-12 w-12 rounded-md object-cover shadow-[var(--shadow-float)] outline outline-1 -outline-offset-1 outline-on-scrim/10"
                    />
                  ))}
                </span>
                {/* It gives way to the actions, which show over it. */}
                <span
                  aria-hidden="true"
                  className="pointer-events-none leading-tight transition-opacity group-focus-within:opacity-0 group-hover:opacity-0"
                >
                  {coversLabel.short}
                </span>
              </>
            ) : (
              <>
                {/* The small well only has room for the text. */}
                <ImageIcon
                  className="pointer-events-none h-7 w-7 shrink-0 @[17rem]:hidden @[26rem]:block compact:@[26rem]:hidden"
                  strokeWidth={1.5}
                  aria-hidden="true"
                />
                <span
                  aria-hidden="true"
                  className="pointer-events-none hidden text-label leading-tight @[17rem]:block"
                >
                  {coverDragging ? tr('editor.coverDropActive') : tr('editor.coverAdd')}
                </span>
              </>
            )}
          </button>
          {coversDiffer && (
            <span id={coversDifferId} className="sr-only">
              {coversLabel?.words ?? tr('editor.coverMixed')}
            </span>
          )}
          {coverActions}
        </div>
      )}
      {/* From 17rem up they go on one line over the title, in the room it keeps at its top and in
          line with its text, so nothing hides the artwork. Out of the flow, neither the size
          landing nor a release with more images moves the form. Only the arrows take the pointer:
          the rest of the line is the title's. */}
      <div
        data-testid="cover-tools"
        className="flex min-w-0 flex-col items-start gap-1.5 @[17rem]:pointer-events-none @[17rem]:absolute @[17rem]:top-0 @[17rem]:left-full @[17rem]:z-10 @[17rem]:ml-[19px] @[17rem]:h-6 @[17rem]:w-max @[17rem]:flex-row @[17rem]:items-center @[17rem]:gap-2"
      >
        {!displayCover && !coversLabel && !readingTags && (
          <p aria-hidden="true" className="text-xs text-fg-faint @[17rem]:hidden">
            {coverDragging ? tr('editor.coverDropActive') : tr('editor.coverAdd')}
          </p>
        )}
        {stepsCovers && (
          <div
            data-testid="cover-image-picker"
            className="flex items-center gap-2 @[17rem]:pointer-events-auto @[17rem]:-ml-1.5 @[17rem]:gap-0.5"
          >
            <button
              type="button"
              data-testid="cover-prev"
              aria-label={tr('editor.coverPrev')}
              onClick={() => pickCoverImage(-1)}
              className="press flex h-6 w-6 items-center justify-center rounded-md text-fg-dim hover:bg-[var(--color-hover)] hover:text-fg"
            >
              <ChevronLeft className="h-3 w-3" aria-hidden="true" />
            </button>
            {(() => {
              const pos = coverChoices.findIndex((c) => c.uri === displayCover) + 1
              const total = coverChoices.length
              // 0 (not '–') when no cover is selected, e.g. just after deleting one: the
              // arrows still step into the choices, so "0/4" reads as "none of 4 picked".
              // Read aloud, "2/4" is "two slash four", so assistive tech gets the words.
              return (
                <>
                  <span
                    data-testid="cover-image-count"
                    aria-hidden="true"
                    className="text-label tabular-nums text-fg-dim"
                  >
                    {`${pos}/${total}`}
                  </span>
                  <span className="sr-only">
                    {pos === 0
                      ? tr('editor.coverPositionNone', { total })
                      : tr('editor.coverPosition', { position: pos, total })}
                  </span>
                </>
              )
            })()}
            <button
              type="button"
              data-testid="cover-next"
              aria-label={tr('editor.coverNext')}
              onClick={() => pickCoverImage(1)}
              className="press flex h-6 w-6 items-center justify-center rounded-md text-fg-dim hover:bg-[var(--color-hover)] hover:text-fg"
            >
              <ChevronRight className="h-3 w-3" aria-hidden="true" />
            </button>
          </div>
        )}
        {displayCover && (
          <div
            data-testid="cover-resolution"
            // The title's own buttons show at the end of this line while it is pointed at or
            // written in. Below 24rem the size reaches them, so it leaves them the room.
            className="flex min-h-[1lh] items-center gap-1.5 whitespace-nowrap text-label @[17rem]:transition-opacity @[17rem]:@max-[24rem]:in-[[data-cover-card]:has([data-heading=title]:is(:hover,:focus-within))]:opacity-0"
          >
            {coverDims && (
              <>
                <span
                  data-testid="cover-quality-dot"
                  data-lowres={isLowResCover(coverDims.w, coverDims.h)}
                  data-shape={
                    isLowResCover(coverDims.w, coverDims.h) ? GRADE_MARK.warn.shape : 'circle'
                  }
                  className={`shrink-0 ${
                    isLowResCover(coverDims.w, coverDims.h)
                      ? GRADE_MARK.warn.className
                      : 'h-1.5 w-1.5 rounded-full bg-good'
                  }`}
                />
                <span className="tabular-nums text-fg-dim">
                  {coverDims.w} × {coverDims.h}
                  <span className="hidden @[26rem]:inline compact:hidden"> px</span>
                </span>
                {/* The mark is the only visual cue, so a low-res cover is also named. */}
                {isLowResCover(coverDims.w, coverDims.h) && (
                  <span className="sr-only">{tr('editor.coverLowRes')}</span>
                )}
              </>
            )}
          </div>
        )}
      </div>
      {/* Drawn in place, so out of what lets the pointer through to the cover. */}
      <ModalExit>
        {lightboxOpen && displayCover && (
          <CoverLightbox
            src={displayCover}
            // Mirrors coverSourceOf: only when the shown cover is the file's own
            // embedded thumbnail does the audio file hold a better original.
            fullResFrom={
              !isMulti && displayCover === item.embeddedCover ? item.inputPath : undefined
            }
            // Same gate and stepper as the well's inline arrows, so the lightbox can
            // browse the file's art and the release's images and close on whichever.
            nav={
              coverChoices.length > 1
                ? {
                    position: coverChoices.findIndex((c) => c.uri === displayCover) + 1,
                    count: coverChoices.length,
                    onStep: pickCoverImage,
                  }
                : undefined
            }
            onClose={() => setLightboxOpen(false)}
          />
        )}
      </ModalExit>
    </div>
  )
}
