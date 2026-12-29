import { ChevronLeft, ChevronRight, X } from 'lucide-react'
import type React from 'react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useCoverFull } from '../hooks/useCoverFull'
import { ModalShell } from './ModalShell'

interface Props {
  // What the editor is already showing — full-size for http/blob covers, the 512px
  // thumbnail for embedded art. Shown immediately so the lightbox never opens blank.
  src: string
  // The audio file whose embedded art `src` is a thumbnail of. Set only when the
  // displayed cover IS the file's own art: the lightbox then pulls the original at
  // full resolution, since scaling up the thumbnail would lie about its quality.
  fullResFrom?: string
  // Set when the well has more than one choice (the file's art plus the release's
  // images): the lightbox shows arrows and a counter that step through them too.
  // Stepping commits live like the well's stepper, so closing on an image leaves it
  // as the cover.
  nav?: { position: number; count: number; onStep: (delta: number) => void }
  onClose: () => void
}

const BAR_BUTTON =
  'press flex h-8 w-8 items-center justify-center rounded-full hover:bg-[var(--color-hover)]'

// The cover at full size: opened by clicking the editor's artwork well, closed by the
// backdrop, the × or Escape. The bar shows the image's real pixel size, the same readout the
// well shows for the thumbnail.
export function CoverLightbox({ src, fullResFrom, nav, onClose }: Props): React.JSX.Element {
  const { t: tr } = useTranslation()
  const [dims, setDims] = useState<{ w: number; h: number } | null>(null)
  const { data: fullSrc } = useCoverFull(fullResFrom)
  const [dimsSrc, setDimsSrc] = useState(src)
  if (dimsSrc !== src) {
    setDimsSrc(src)
    setDims(null)
  }

  // The lightbox is editor-local, so it dismisses itself. Captured and prevented: App's
  // global handler is registered first and, with no App modal open, would otherwise clear
  // the selection and unmount the editor along with the cover, or step the list behind it.
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose()
      else if (nav && e.key === 'ArrowLeft') nav.onStep(-1)
      else if (nav && e.key === 'ArrowRight') nav.onStep(1)
      else return
      e.preventDefault()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [onClose, nav])

  return (
    <ModalShell
      onClose={onClose}
      backdropTestId="cover-lightbox-backdrop"
      dialogTestId="cover-lightbox"
      label={tr('editor.coverView')}
      className="pointer-events-none flex h-screen w-[calc(100vw-48px)] flex-col items-center gap-4 shadow-none!"
      behind={
        <div
          data-testid="cover-lightbox-light"
          aria-hidden="true"
          className="cover-light pointer-events-none absolute inset-0 overflow-hidden bg-scrim"
        >
          <img src={src} alt="" />
        </div>
      }
    >
      {/* The cover is never blown up past its own pixels, which would blur the very detail it is
      opened to judge, and its rounded edge hugs the picture rather than the empty square around
      a cover that is not square. */}
      <div className="flex min-h-0 w-full flex-1 items-center justify-center">
        <img
          data-testid="cover-lightbox-img"
          src={fullSrc ?? src}
          alt={tr('editor.coverAlt')}
          onLoad={(e) =>
            setDims({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })
          }
          className="pointer-events-auto max-h-full max-w-full rounded-xl outline outline-1 -outline-offset-1 outline-on-scrim/10"
        />
      </div>
      {/* One bar in one place, whatever the cover measures. The size keeps its room while the
      next image loads, or the arrows would move under the pointer. */}
      <div
        data-testid="cover-lightbox-bar"
        className="toast-material pointer-events-auto flex h-12 shrink-0 items-center gap-2 rounded-full px-2 text-xs tabular-nums"
      >
        {nav && (
          <>
            <button
              type="button"
              data-testid="cover-lightbox-prev"
              onClick={() => nav.onStep(-1)}
              aria-label={tr('editor.coverPrev')}
              className={BAR_BUTTON}
            >
              <ChevronLeft className="h-5 w-5" aria-hidden="true" />
            </button>
            <span data-testid="cover-lightbox-count" className="min-w-8 text-center">
              {nav.position}/{nav.count}
            </span>
            <button
              type="button"
              data-testid="cover-lightbox-next"
              onClick={() => nav.onStep(1)}
              aria-label={tr('editor.coverNext')}
              className={BAR_BUTTON}
            >
              <ChevronRight className="h-5 w-5" aria-hidden="true" />
            </button>
          </>
        )}
        <span data-testid="cover-lightbox-resolution" className="min-w-28 text-center">
          {dims && `${dims.w} × ${dims.h} px`}
        </span>
      </div>
      {/* Clear of the title bar, whose drag region would take the click. */}
      <button
        type="button"
        data-testid="cover-lightbox-close"
        onClick={onClose}
        aria-label={tr('common.close')}
        className="toast-material press pointer-events-auto absolute top-10 right-0 flex h-8 w-8 items-center justify-center rounded-full"
      >
        <X className="h-4 w-4" aria-hidden="true" />
      </button>
    </ModalShell>
  )
}
