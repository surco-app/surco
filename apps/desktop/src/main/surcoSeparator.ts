import { execFile } from 'node:child_process'
import { access, mkdir, rename } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { app } from 'electron'

const run = promisify(execFile)

const FILE_NAME = 'Surco separator.mp3'

export function surcoSeparatorDir(): string {
  return join(app.getPath('userData'), 'separator')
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
