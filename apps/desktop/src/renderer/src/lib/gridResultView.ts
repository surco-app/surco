import type { TFunction } from 'i18next'
import { programOf } from '../../../shared/djProgram'
import type { GridAdjustResult } from './gridAdjust'
import { gridAsideReason } from './gridAsideReason'
import { formatUpTo } from './numberFormat'
import { LIBRARY_NAME } from './reviewLibraries'

export type GridResultKind =
  | 'idle'
  | 'off'
  | 'measuring'
  | 'on'
  | 'adjusted'
  | 'noBetter'
  | 'tempo'
  | 'cueJump'
  | 'split'
  | 'unmeasured'
  | 'otherAudio'

export type GridResultTone = 'muted' | 'warn' | 'faint' | 'good' | 'accent'

export type GridResultIcon =
  | 'grid'
  | 'dot'
  | 'working'
  | 'check'
  | 'equal'
  | 'notEqual'
  | 'cue'
  | 'split'
  | 'ring'
  | 'other'

export interface GridResultView {
  kind: GridResultKind
  tone: GridResultTone
  icon: GridResultIcon
  // Two or three words beside the button, read without a tooltip.
  words: string
  // The whole of it, for the tooltip and the screen reader.
  sentence: string
}

// What Cuadrar has to say on the track on screen. Other audio comes first: nothing measured on
// the program's grid is about the file that plays. Then the press under way, then what the
// press answered, then what the grid check read before any press.
export function gridResultView(
  tr: TFunction,
  language: string,
  contentId: string,
  at: {
    result: GridAdjustResult | null
    measuring: boolean
    otherAudio: boolean
    offMs: number | null
  },
): GridResultView {
  const words = (key: string, values?: Record<string, unknown>) =>
    tr(`editor.cues.grid.result.words.${key}`, values)
  const sentence = (key: string, values?: Record<string, unknown>) =>
    tr(`editor.cues.grid.result.sentence.${key}`, values)
  const { result } = at
  if (at.otherAudio)
    return {
      kind: 'otherAudio',
      tone: 'warn',
      icon: 'other',
      words: words('otherAudio'),
      sentence: tr('editor.cues.grid.otherAudio', {
        program: LIBRARY_NAME[programOf(contentId)],
      }),
    }
  if (at.measuring)
    return {
      kind: 'measuring',
      tone: 'faint',
      icon: 'working',
      words: words('measuring'),
      sentence: sentence('measuring'),
    }
  if (result?.kind === 'fine')
    return { kind: 'on', tone: 'good', icon: 'check', words: words('on'), sentence: sentence('on') }
  if (result?.kind === 'unmeasured')
    return {
      kind: 'unmeasured',
      tone: 'faint',
      icon: 'ring',
      words: words('unmeasured'),
      sentence: tr('editor.cues.gridBatch.unmeasured'),
    }
  if (result?.kind === 'adjusted') {
    const { beforeMs, afterMs } = result
    // Only the figures there are, as the To review pill writes them. With no distance after,
    // the one before alone would read as where the grid is now.
    const told =
      afterMs === null
        ? { words: words('adjustedBare'), sentence: sentence('adjustedBare') }
        : beforeMs === null
          ? {
              words: words('adjusted', { ms: `${afterMs} ms` }),
              sentence: sentence('adjustedNow', { after: afterMs }),
            }
          : {
              words: words('adjusted', { ms: `${Math.round(beforeMs)} → ${afterMs} ms` }),
              sentence: sentence('adjusted', { before: Math.round(beforeMs), after: afterMs }),
            }
    return { kind: 'adjusted', tone: 'accent', icon: 'check', ...told }
  }
  if (result?.kind === 'review') {
    const { reason } = result
    const told = gridAsideReason(tr, language, contentId, reason)
    if (reason.kind === 'noBetter')
      return {
        kind: 'noBetter',
        tone: 'faint',
        icon: 'equal',
        words: words('noBetter'),
        sentence: told,
      }
    if (reason.kind === 'tempo')
      return {
        kind: 'tempo',
        tone: 'warn',
        icon: 'notEqual',
        words: words('tempo', {
          heard: formatUpTo(reason.heardBpm, 1, language),
          bpm: formatUpTo(reason.programBpm, 1, language),
        }),
        sentence: told,
      }
    if (reason.kind === 'cueJump')
      return {
        kind: 'cueJump',
        tone: 'warn',
        icon: 'cue',
        words: words('cueJump', { ms: Math.round(Math.abs(reason.ms)) }),
        sentence: told,
      }
    return { kind: 'split', tone: 'warn', icon: 'split', words: words('split'), sentence: told }
  }
  if (at.offMs !== null) {
    const ms = Math.round(at.offMs)
    return {
      kind: 'off',
      tone: 'warn',
      icon: 'dot',
      words: words('off', { ms }),
      sentence: sentence('off', { ms }),
    }
  }
  return {
    kind: 'idle',
    tone: 'muted',
    icon: 'grid',
    words: '',
    sentence: tr('editor.cues.grid.autoHint'),
  }
}
