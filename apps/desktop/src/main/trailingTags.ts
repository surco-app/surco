import { open } from 'node:fs/promises'
import { leadingId3v2Size } from './id3Header'

const ID3V1_BYTES = 128
const APE_BLOCK_BYTES = 32
const APE_HAS_HEADER = 0x80000000

// The part of the bytes after the leading ID3v2 tag that is audio, the rest being tags at the
// end (ID3v1, APEv2). ffprobe estimates a length with no frame count from all those bytes, so a
// cover another program writes there made the track longer.
export async function audioShare(file: string): Promise<number> {
  const fh = await open(file, 'r')
  try {
    const read = async (at: number, length: number): Promise<Buffer> => {
      const buf = Buffer.alloc(length)
      await fh.read(buf, 0, length, Math.max(0, at))
      return buf
    }
    const { size } = await fh.stat()
    const start = leadingId3v2Size(await read(0, 10))
    let end = size
    if ((await read(end - ID3V1_BYTES, 3)).toString('latin1') === 'TAG') end -= ID3V1_BYTES
    const footer = await read(end - APE_BLOCK_BYTES, APE_BLOCK_BYTES)
    if (footer.toString('latin1', 0, 8) === 'APETAGEX') {
      const headed = (footer.readUInt32LE(20) & APE_HAS_HEADER) !== 0
      end -= footer.readUInt32LE(12) + (headed ? APE_BLOCK_BYTES : 0)
    }
    return end > start ? (end - start) / (size - start) : 1
  } finally {
    await fh.close()
  }
}
