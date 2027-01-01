import { FolderPlus, X } from 'lucide-react'
import type React from 'react'
import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import type { PendingNew } from '../hooks/useTrackLibrary'
import { useActionLine } from '../lib/actionLine'
import { isCut } from './ActionLine'
import { PILL_ACTION, PILL_MENU_MAIN, PILL_MENU_SECOND, Pill } from './Pill'
import { Tooltip } from './Tooltip'

// The root is a raw OS path, backslashed on Windows.
const folderOf = (root: string): string => root.split(/[/\\]/).pop() || root

// The tracks that came to the loaded folders, offered until the DJ loads or declines them.
export function NewTracksPill({
  offers,
  onLoad,
  onDecline,
}: {
  offers: PendingNew[]
  onLoad: () => void
  onDecline: () => void
}): React.JSX.Element | null {
  const { t: tr } = useTranslation()
  const line = useActionLine()
  const sentences = offers.map(({ root, paths }) => ({
    root,
    text: tr('newTracks.prompt', { count: paths.length, folder: folderOf(root) }),
  }))
  const said = sentences.map(({ text }) => text).join(' · ')
  const count = offers.reduce((sum, { paths }) => sum + paths.length, 0)
  // Only when more came: loading some of them by hand takes the count down and is no news.
  const heard = useRef(0)
  useEffect(() => {
    if (count > heard.current) line.announce(said)
    heard.current = count
  }, [count, said, line])
  return (
    <Pill
      testid="new-tracks"
      said={said}
      hidden={count === 0}
      actions={
        <>
          <button
            type="button"
            data-testid="new-tracks-load"
            onClick={onLoad}
            className={PILL_ACTION}
          >
            {tr('newTracks.load')}
          </button>
          <button
            type="button"
            data-testid="new-tracks-decline"
            aria-label={tr('newTracks.decline')}
            onClick={onDecline}
            className="press mr-0.5 flex h-5 w-5 items-center justify-center rounded-full text-fg-muted hover:bg-[var(--color-hover)] hover:text-fg @max-[74rem]:hidden"
          >
            <X className="h-3 w-3" aria-hidden="true" />
            <Tooltip label={tr('newTracks.decline')} />
          </button>
        </>
      }
      menu={() => (
        <div>
          {sentences.map(({ root, text }) => (
            <Sentence key={root} text={text} />
          ))}
          <div className="mt-2 flex justify-end gap-2">
            <button
              type="button"
              data-testid="new-tracks-menu-decline"
              onClick={onDecline}
              className={PILL_MENU_SECOND}
            >
              {tr('newTracks.decline')}
            </button>
            <button
              type="button"
              data-testid="new-tracks-menu-load"
              onClick={onLoad}
              className={PILL_MENU_MAIN}
            >
              {tr('newTracks.load')}
            </button>
          </div>
        </div>
      )}
    >
      <FolderPlus className="h-3.5 w-3.5" aria-hidden="true" />
      <span className="tabular-nums">
        <span className="@max-[74rem]:hidden">{tr('newTracks.pill', { count })}</span>
        <span aria-hidden="true" className="hidden @max-[74rem]:inline">
          {count}
        </span>
      </span>
    </Pill>
  )
}

function Sentence({ text }: { text: string }): React.JSX.Element {
  const ref = useRef<HTMLParagraphElement>(null)
  return (
    <p ref={ref} className="truncate px-1.5 py-0.5 font-semibold text-fg">
      {text}
      <Tooltip label={text} showIf={() => isCut(ref.current)} />
    </p>
  )
}
