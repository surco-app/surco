// Paths a write is landing over right now: from the moment Surco's own streams of the file
// are cut for it until the rename has landed or given up. On Windows the player reloads the
// moment its stream is cut; it reopened the file between two rename attempts, a second cut
// sent it to the recovery transcode, whose ffmpeg holds the file where releaseMediaFile
// cannot reach, and the save failed as "in use" because of Surco itself. A media request for
// such a path waits for the write instead of opening the file.
const writing = new Map<string, Promise<void>>()

// The longest a request waits: renameWithRetry's whole retry budget (~3.1 s) plus a margin
// for the attempts themselves on a slow volume. A write that outlives it (a hung share) must
// not hang playback: the request then goes on as it did before this wait existed.
export const MEDIA_WRITE_WAIT_MS = 5_000

export function beginMediaWrite(path: string): () => void {
  let end = (): void => {}
  const done = new Promise<void>((resolve) => {
    end = resolve
  })
  writing.set(path, done)
  return () => {
    if (writing.get(path) === done) writing.delete(path)
    end()
  }
}

export async function mediaWriteSettled(path: string): Promise<void> {
  const done = writing.get(path)
  if (!done) return
  let timer: ReturnType<typeof setTimeout> | undefined
  await Promise.race([
    done,
    new Promise<void>((resolve) => {
      timer = setTimeout(resolve, MEDIA_WRITE_WAIT_MS)
    }),
  ])
  clearTimeout(timer)
}
