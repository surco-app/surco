import { extname } from 'node:path'
import { readTagFormats } from './tagFormats'

const FILLED_EXTS = new Set(['.mp3', '.wav', '.aif', '.aiff', '.flac', '.m4a'])

// A WAV keeps a grouping only in an ID3 chunk. One with nothing but an INFO list would get a
// new chunk mirroring the list, the artist landing as album artist, and a DJ program that
// reads that chunk first would lose the artist: a write nobody asked for leaves it alone.
export async function groupingFillWritable(path: string): Promise<boolean> {
  const ext = extname(path).toLowerCase()
  if (!FILLED_EXTS.has(ext)) return false
  if (ext !== '.wav') return true
  return (await readTagFormats(path)).some((format) => format.startsWith('ID3v2'))
}
