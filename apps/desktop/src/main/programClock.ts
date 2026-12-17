import type { DjProgram } from '../shared/djProgram'
import { SAME_CLOCK_FILE } from '../shared/gridEdit'
import { mp3Head, mpeg1Info, rekordboxLeadOfFile } from './rekordboxTimeline'
import { seratoLeadOfFile } from './seratoClock'
import { traktorLeadOfFile } from './traktorTimeline'

const MP3_FRAME_SAMPLES = 1152

async function virtualdjLeadOfFile(file: string): Promise<number | null> {
  if (SAME_CLOCK_FILE.test(file)) return 0
  if (!/\.mp3$/i.test(file)) return null
  const head = await mp3Head(file).catch(() => null)
  const info = head && mpeg1Info(head)
  if (!info) return null
  // VirtualDJ places MP3 cues one frame before Serato (docs/virtualdj-medidas.md)
  return (
    (await seratoLeadOfFile(file, info.sampleRate)) - (MP3_FRAME_SAMPLES / info.sampleRate) * 1000
  )
}

export async function programLeadOfFile(program: DjProgram, file: string): Promise<number | null> {
  switch (program) {
    case 'rekordbox':
      return rekordboxLeadOfFile(file)
    case 'traktor':
      return traktorLeadOfFile(file)
    case 'serato':
      return 0
    case 'engine':
      return SAME_CLOCK_FILE.test(file) ? 0 : null
    case 'virtualdj':
      return virtualdjLeadOfFile(file)
  }
}
