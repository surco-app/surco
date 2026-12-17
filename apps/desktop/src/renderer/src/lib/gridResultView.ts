import type { TFunction } from 'i18next'
import { programOf } from '../../../shared/djProgram'
import type { EditableGrid } from '../../../shared/gridEdit'
import type { GridAdjustResult } from './gridAdjust'
import { gridAsideReason } from './gridAsideReason'
import type { GridGateKey } from './gridGate'
import { formatUpTo } from './numberFormat'
import { LIBRARY_NAME } from './reviewLibraries'

export type GridResultKind =
  | 'idle'
  | 'off'
  | 'offTempo'
  | 'measuring'
  | 'on'
  | 'adjusted'
  | 'unsaved'
  | 'noBetter'
  | 'tempo'
  | 'cueJump'
  | 'split'
  | 'unmeasured'
  | 'otherAudio'
  | 'fixed'
  | 'notYet'
  | 'provisional'
  | 'draft'
  | 'varying'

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
  | 'lock'

export interface GridResultView {
  kind: GridResultKind
  tone: GridResultTone
  icon: GridResultIcon
  // Two or three words beside the button, read without a tooltip.
  words: string
  // The whole of it, for the tooltip and the screen reader.
  sentence: string
}

// Why the editor turns Cuadrar off, by the sentence its tooltip gives. Other audio is told apart.
const CLOSED: Record<Exclude<GridGateKey, 'editor.cues.grid.otherAudio'>, GridResultKind> = {
  'editor.cues.grid.serato': 'fixed',
  'editor.cues.grid.virtualdj': 'fixed',
  'editor.cues.grid.unmeasured': 'notYet',
  'editor.cues.grid.provisional': 'provisional',
  'editor.cues.grid.surcoDraft': 'draft',
  'editor.cues.grid.varying': 'varying',
}

// What Cuadrar has to say on the track on screen. Other audio comes first: nothing measured on
// the program's grid is about the file that plays. Then why the button is off, the press under
// way, what the press answered, and what the grid check read before any press.
export function gridResultView(
  tr: TFunction,
  language: string,
  contentId: string,
  at: {
    result: GridAdjustResult | null
    measuring: boolean
    otherAudio: boolean
    gate: GridGateKey | null
    noKicks: boolean
    // What the check taken on opening says is wrong with the grid: how many ms off the beats,
    // or that it hears another tempo, a fact with no figure.
    off: number | 'tempo' | null
    // The editor's sentence for a save the program refused or that failed, while one stands.
    saveFailed?: string | null
  },
): GridResultView {
  const words = (key: string, values?: Record<string, unknown>) =>
    tr(`editor.cues.grid.result.words.${key}`, values)
  const sentence = (key: string, values?: Record<string, unknown>) =>
    tr(`editor.cues.grid.result.sentence.${key}`, values)
  const { result } = at
  const program = LIBRARY_NAME[programOf(contentId)]
  if (at.otherAudio)
    return {
      kind: 'otherAudio',
      tone: 'warn',
      icon: 'other',
      words: words('otherAudio'),
      sentence: tr('editor.cues.grid.otherAudio', { program }),
    }
  if (at.gate !== null && at.gate !== 'editor.cues.grid.otherAudio') {
    const kind = CLOSED[at.gate]
    return {
      kind,
      tone: 'faint',
      icon: 'lock',
      words: words(kind, { program }),
      sentence: tr(at.gate, { program }),
    }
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
  if (result?.kind === 'unmeasured' || (result === null && at.noKicks))
    return {
      kind: 'unmeasured',
      tone: 'faint',
      icon: 'ring',
      words: words('unmeasured'),
      sentence: tr('editor.cues.gridBatch.unmeasured'),
    }
  // The adjusted grid is on screen but not in the program: told as done, the tick read as saved.
  if (result?.kind === 'adjusted' && at.saveFailed)
    return {
      kind: 'unsaved',
      tone: 'warn',
      icon: 'dot',
      words: tr('editor.cues.unsaved'),
      sentence: at.saveFailed,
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
  if (typeof at.off === 'number') {
    const ms = Math.round(at.off)
    return {
      kind: 'off',
      tone: 'warn',
      icon: 'dot',
      words: words('off', { ms }),
      sentence: sentence('off', { ms }),
    }
  }
  if (at.off === 'tempo')
    return {
      kind: 'offTempo',
      tone: 'warn',
      icon: 'notEqual',
      words: words('offTempo'),
      sentence: tr('trackList.gridTempo'),
    }
  return {
    kind: 'idle',
    tone: 'muted',
    icon: 'grid',
    words: '',
    sentence: tr('editor.cues.grid.autoHint'),
  }
}

// How far Cuadrar moved a grid of one tempo, the one figure the wave tells. The anchors are
// downbeats, so the move is read within a bar and a move of a beat or more keeps its size and
// sign. A fit keeps the tempo to a few decimals, so the move is one figure while it changes by
// under a millisecond from the first beat of the track to the last. With stretches, or a tempo
// that drifts more, it differs along the track: none.
export function gridMoveMs(
  before: EditableGrid,
  after: EditableGrid,
  durationMs: number,
): number | null {
  if ((before.zones?.length ?? 0) > 0 || (after.zones?.length ?? 0) > 0) return null
  const was = 60000 / before.bpm
  const now = 60000 / after.bpm
  const moveAt = (beat: number) => after.anchorMs + beat * now - (before.anchorMs + beat * was)
  const first = Math.ceil(-before.anchorMs / was)
  const last = Math.floor((durationMs - before.anchorMs) / was)
  if (Math.abs(moveAt(last) - moveAt(first)) >= 1) return null
  const bar = 4 * now
  const move = moveAt(first)
  return move - bar * Math.round(move / bar)
}
