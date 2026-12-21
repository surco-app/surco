import type { ReadStream } from 'node:fs'

// Every surco:// read stream currently open on an original file (served as it is, or an
// AIFF served as a WAV from its own bytes), keyed by the path the renderer asked for. A
// stream of a temp (transcode, art-stripped FLAC, recovery WAV) is not registered: it does
// not hold the original, so a save over the original has nothing to release there.
const open = new Map<string, Set<ReadStream>>()

export function trackMediaStream(requestedPath: string, stream: ReadStream): void {
  const streams = open.get(requestedPath) ?? new Set<ReadStream>()
  streams.add(stream)
  open.set(requestedPath, streams)
  // A stream that ends on its own (track played out, seek superseded it) must leave
  // the registry, or a later release would await a 'close' that already fired.
  stream.on('close', () => untrackMediaStream(requestedPath, stream))
}

export function untrackMediaStream(requestedPath: string, stream: ReadStream): void {
  const streams = open.get(requestedPath)
  if (!streams) return
  streams.delete(stream)
  if (streams.size === 0) open.delete(requestedPath)
}

// A deck's decode of an original file: its ffmpeg holds the file as a stream does, and on
// Windows failed a save landing over the track as "in use", by Surco itself. Each is let go of
// by the release it is handed, which resolves once the process is gone; returns its removal.
const decodes = new Map<string, Set<() => Promise<void>>>()

export function trackMediaDecode(requestedPath: string, release: () => Promise<void>): () => void {
  const held = decodes.get(requestedPath) ?? new Set<() => Promise<void>>()
  held.add(release)
  decodes.set(requestedPath, held)
  return () => {
    held.delete(release)
    if (held.size === 0 && decodes.get(requestedPath) === held) decodes.delete(requestedPath)
  }
}

// Closes every stream holding the file and resolves only once the OS descriptors are
// gone. Awaiting 'close' rather than returning after destroy() is the whole contract:
// destroy() merely requests teardown, and on Windows the rename fails while the
// descriptor lives, which is what made the previous renderer-side fix a race the user
// saw as "it works on the third or fourth try".
export async function releaseMediaFile(requestedPath: string): Promise<void> {
  const streams = open.get(requestedPath) ?? new Set<ReadStream>()
  const held = [...(decodes.get(requestedPath) ?? [])]
  await Promise.all([
    ...held.map((release) => release()),
    ...[...streams].map(
      (stream) =>
        new Promise<void>((resolve) => {
          stream.on('close', () => resolve())
          stream.destroy()
        }),
    ),
  ])
  // Nothing to drop here: each closed stream already left the registry on its own 'close'
  // (see trackMediaStream), and a stream a range request registered while this waited is
  // still open and must stay where the next release can find it.
}

// Whether a stream or a deck's decode holds the file now, however its name is spelled: the
// renderer and Music may hand the same file in different normal forms.
export function mediaFileHeld(path: string): boolean {
  const key = path.normalize('NFC')
  return [...open.keys(), ...decodes.keys()].some((held) => held.normalize('NFC') === key)
}
