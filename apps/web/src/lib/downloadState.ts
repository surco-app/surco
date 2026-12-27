// What the download CTA should say once the releases fetch has run its course. A failed
// request needs no state of its own: the button then builds the installer URL from the
// version the site was built with, so it resolves an href like a successful one.
export type DownloadState = 'ready' | 'pending' | 'unsupported'

export function downloadState({
  href,
  settled = true,
}: {
  href: string | null
  // Defaults true so callers asking about a resolved href don't have to say so.
  settled?: boolean
}): DownloadState {
  if (href !== null) return 'ready'
  if (!settled) return 'pending'
  return 'unsupported'
}
