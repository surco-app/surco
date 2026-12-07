import { execFile } from 'node:child_process'
import { access, mkdir, rename } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { app } from 'electron'
import log from 'electron-log/main'
import { emptyMetadata } from '../shared/metadata'
import type { RekordboxPlaylistEdit } from '../shared/types'
import { type ContentFacts, readContentFacts } from './rekordboxContentAdd'
import { rekordboxMetaFrom } from './rekordboxMetadata'

const run = promisify(execFile)

const FILE_NAME = 'Surco separator.mp3'

export function surcoSeparatorDir(): string {
  return join(app.getPath('userData'), 'separator')
}

export function surcoSeparatorFile(): string {
  return join(surcoSeparatorDir(), FILE_NAME)
}

// No title and under 2 s: that is what the rekordbox and Traktor readers treat as a
// separator. It is written to .part first so a crash never leaves a half file that a later
// call would take as already made.
export async function ensureSurcoSeparator(dir: string, ffmpeg?: string): Promise<string> {
  const file = join(dir, FILE_NAME)
  try {
    await access(file)
    return file
  } catch {}
  await mkdir(dir, { recursive: true })
  const bin = ffmpeg ?? (await import('./binaries')).ffmpegPath
  const part = `${file}.part`
  await run(bin, [
    '-y',
    '-v',
    'error',
    '-f',
    'lavfi',
    '-i',
    'anullsrc=r=44100:cl=stereo',
    '-t',
    '1',
    '-c:a',
    'libmp3lame',
    '-b:a',
    '320k',
    '-map_metadata',
    '-1',
    '-f',
    'mp3',
    part,
  ])
  await rename(part, file)
  return file
}

// What rekordbox and Traktor both write into a collection entry for the file.
export async function surcoSeparatorFacts(): Promise<ContentFacts | null> {
  const { probeDuration, probeProperties } = await import('./ffmpeg')
  return readContentFacts(
    await ensureSurcoSeparator(surcoSeparatorDir()),
    rekordboxMetaFrom(emptyMetadata()),
    { properties: probeProperties, duration: (p) => probeDuration(p) },
  )
}

// Surco's separator is made (ffmpeg, once) and read in the IPC, before the write: the
// writes are synchronous and only take the facts as data. It is only made for a collection
// without a separator of its own, or one that could not be read to tell: the write looks
// again and still prefers the DJ's. A failure costs the breaks, not the edit.
export async function surcoSeparatorFor(
  edit: RekordboxPlaylistEdit,
  own: () => Promise<boolean>,
  make: () => Promise<ContentFacts | null>,
  program: string,
): Promise<ContentFacts | undefined> {
  const wanted =
    edit.kind === 'insertSeparator' ||
    (edit.kind === 'create' && !!edit.tracks?.some((t) => t.separator))
  if (!wanted || (await own().catch(() => false))) return undefined
  try {
    const facts = await make()
    if (facts) return facts
    log.warn(`${program}: Surco's separator could not be read, so it is left out`)
  } catch (err) {
    log.warn(`${program}: Surco's separator could not be made, so it is left out: ${String(err)}`)
  }
  return undefined
}
