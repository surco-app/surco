import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import ffmpegStatic from 'ffmpeg-static'

const FF = ffmpegStatic as unknown as string
const PICTURE = 6

// A FLAC whose cover is a JPEG its PICTURE block calls image/png, as some taggers write it
// (found 03/12 on a downloaded makina rip). ffmpeg will not write one, so the block is
// relabelled by hand.
export function flacWithMislabeledCover(wav: string, dir: string): string {
  const jpeg = join(dir, 'cover.jpg')
  const labelled = join(dir, 'labelled.flac')
  execFileSync(FF, [
    '-v',
    'error',
    '-y',
    '-f',
    'lavfi',
    '-i',
    'color=red:s=64x64',
    '-frames:v',
    '1',
    jpeg,
  ])
  execFileSync(FF, [
    ...['-v', 'error', '-y', '-i', wav, '-i', jpeg, '-map', '0', '-map', '1'],
    ...['-c:a', 'flac', '-c:v', 'copy', '-disposition:v', 'attached_pic', labelled],
  ])
  const flac = readFileSync(labelled)
  const blocks: Buffer[] = [flac.subarray(0, 4)]
  let at = 4
  for (;;) {
    const header = flac[at]
    const length = flac.readUIntBE(at + 1, 3)
    let body = flac.subarray(at + 4, at + 4 + length)
    at += 4 + length
    if ((header & 0x7f) === PICTURE) {
      const mimeLength = body.readUInt32BE(4)
      const mime = Buffer.from('image/png')
      const size = Buffer.alloc(4)
      size.writeUInt32BE(mime.length)
      body = Buffer.concat([body.subarray(0, 4), size, mime, body.subarray(8 + mimeLength)])
    }
    const head = Buffer.alloc(4)
    head[0] = header
    head.writeUIntBE(body.length, 1, 3)
    blocks.push(head, body)
    if (header & 0x80) break
  }
  const out = join(dir, 'mislabeled.flac')
  writeFileSync(out, Buffer.concat([...blocks, flac.subarray(at)]))
  return out
}
