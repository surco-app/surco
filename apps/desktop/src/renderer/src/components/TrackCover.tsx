import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'

// Covers that have drawn once: a row drawn again (a list scrolled back) shows its cover at once
// instead of fading it in from nothing every time.
const drawn = new Set<string>()

interface Props {
  path: string | null
  url?: string
  size: number | string
  radius: number | string
  testid: string
}

export function TrackCover({ path, url, size, radius, testid }: Props) {
  const { data } = useQuery({
    queryKey: ['mix-cover', path],
    queryFn: () => window.api.readCover(path as string),
    enabled: path !== null && !url,
    staleTime: Number.POSITIVE_INFINITY,
    retry: false,
  })
  const thumbUrl = url ?? data?.thumbUrl
  const [shown, setShown] = useState<string | null>(
    thumbUrl && drawn.has(thumbUrl) ? thumbUrl : null,
  )

  return (
    <div
      data-testid={testid}
      data-loaded={thumbUrl ? 'true' : undefined}
      className="relative shrink-0 overflow-hidden bg-[var(--color-panel-2)]"
      style={{ width: size, height: size, borderRadius: radius }}
    >
      {thumbUrl && (
        <img
          key={thumbUrl}
          data-shown={shown === thumbUrl}
          src={thumbUrl}
          alt=""
          decoding="async"
          className={`absolute inset-0 size-full object-cover transition-opacity duration-120 outline outline-1 -outline-offset-1 outline-on-scrim/10 ${shown === thumbUrl ? 'opacity-100' : 'opacity-0'}`}
          style={{ borderRadius: radius }}
          onLoad={() => {
            drawn.add(thumbUrl)
            setShown(thumbUrl)
          }}
        />
      )}
    </div>
  )
}
