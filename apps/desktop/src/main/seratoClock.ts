import { extname } from 'node:path'
import { m4aMoov, m4aPrimingMs, mp3Head, mpeg1Info } from './rekordboxTimeline'

const MP3_FRAME_SAMPLES = 1152
const MP3_DECODER_DELAY = 529
const DELAY_WRITERS = new Set(['LAME', 'Lavc', 'Lavf'])

function isM4a(ext: string): boolean {
  return ext === '.m4a' || ext === '.mp4'
}

function mp3LeadMs(head: Buffer): number {
  const info = mpeg1Info(head)
  if (!info) return 0
  const skipped = DELAY_WRITERS.has(info.encoder) ? info.delay + MP3_DECODER_DELAY : 0
  return ((MP3_FRAME_SAMPLES + skipped) / info.sampleRate) * 1000
}

// Serato drops the priming of an AAC M4A once more than ffmpeg, which already drops it, so its clock
// sits one priming before Surco's. Measured with 1024 samples (ffmpeg's AAC, 03/11) and 2112
// (aac_at, 17/12), both at minus the priming.
export function seratoLeadMs(ext: string, head: Buffer, sampleRate: number): number {
  const kind = ext.toLowerCase()
  // 0 minus, not unary minus: a priming of 0 must give 0, not -0.
  if (isM4a(kind)) return 0 - m4aPrimingMs(head, sampleRate)
  if (kind === '.mp3') return mp3LeadMs(head)
  return 0
}

export async function seratoLeadOfFile(file: string, sampleRate: number): Promise<number> {
  const ext = extname(file).toLowerCase()
  if (isM4a(ext)) return seratoLeadMs(ext, await m4aMoov(file), sampleRate)
  if (ext !== '.mp3') return 0
  const head = await mp3Head(file)
  return head ? seratoLeadMs(ext, head, sampleRate) : 0
}
