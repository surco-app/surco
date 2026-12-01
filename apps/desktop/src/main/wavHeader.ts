import { open } from 'node:fs/promises'
import type { ReadAt } from './aiffWav'

// A WAV is served as it is, and an element playing it decodes every later byte range with
// the header it read first. A tag write that leaves the format and the place of the samples
// as they were changes nothing the element relies on; one that changes either makes those
// ranges noise. The signature is exactly those: the fmt chunk, and the offset and size of the
// data chunk.

// A real WAV carries a handful of chunks (fmt, LIST, id3, bext, cue, ...); the cap keeps the
// read bounded on a file whose chunk headers are nonsense.
const MAX_CHUNKS = 64

// null when the file is not a RIFF WAVE with both a fmt and a data chunk: it is then served
// without a signature, as every format was before.
export async function wavSignature(readAt: ReadAt, fileSize: number): Promise<string | null> {
  const head = await readAt(0, 12)
  if (head.length < 12) return null
  if (head.toString('latin1', 0, 4) !== 'RIFF' || head.toString('latin1', 8, 12) !== 'WAVE')
    return null
  let fmt: string | null = null
  let data: string | null = null
  let pos = 12
  for (let n = 0; n < MAX_CHUNKS && pos + 8 <= fileSize && (fmt === null || data === null); n++) {
    const header = await readAt(pos, 8)
    if (header.length < 8) return null
    const id = header.toString('latin1', 0, 4)
    const size = header.readUInt32LE(4)
    if (id === 'fmt ') fmt = (await readAt(pos + 8, Math.min(size, 64))).toString('hex')
    // Only where the samples are: their bytes are never read.
    else if (id === 'data') data = `${pos + 8}:${size}`
    // Chunks are padded to an even length; the pad byte is not counted in their size.
    pos += 8 + size + (size & 1)
  }
  return fmt !== null && data !== null ? `${fmt}:${data}` : null
}

export async function wavSignatureFile(path: string): Promise<string | null> {
  const file = await open(path, 'r')
  try {
    const { size } = await file.stat()
    return await wavSignature(async (position, length) => {
      const buffer = Buffer.alloc(length)
      const { bytesRead } = await file.read(buffer, 0, length, position)
      return buffer.subarray(0, bytesRead)
    }, size)
  } finally {
    await file.close()
  }
}
