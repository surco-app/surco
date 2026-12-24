import type { TFunction } from 'i18next'
import { programOf } from '../../../shared/djProgram'
import type { EditableGrid } from '../../../shared/gridEdit'
import type { GridAdjustResult } from './gridAdjust'
import { gridAsideReason } from './gridAsideReason'
import type { GridGateKey } from './gridGate'
import { LIBRARY_NAME } from './reviewLibraries'
import type { ReviewDecision } from './reviewRun'

export type GridResultKind =
  | 'idle'
  | 'off'
  | 'offTempo'
  | 'measuring'
  | 'on'
  | 'adjusted'
  | 'unsaved'
  | 'noBetter'
  | 'editor'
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
  | 'squared'
  | 'untouched'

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
    // What the DJ answered for the track under a quick review: newer than anything else here.
    decided?: ReviewDecision
    // Cuadrar laid the split on screen and left it unsaved: the DJ is told to look, not to
    // press. Once they saved it there is nothing left to look at or to press for.
    splitLaid?: 'draft' | 'saved'
  },
): GridResultView {
  const sentence = (key: string, values?: Record<string, unknown>) =>
    tr(`editor.cues.grid.result.sentence.${key}`, values)
  if (at.decided === 'accepted')
    return {
      kind: 'squared',
      tone: 'accent',
      icon: 'check',
      sentence: tr('editor.cues.reviewRun.accepted'),
    }
  if (at.decided === 'left')
    return {
      kind: 'untouched',
      tone: 'faint',
      icon: 'ring',
      sentence: tr('editor.cues.reviewRun.left'),
    }
  const splitSaved =
    at.result?.kind === 'review' && at.result.reason.kind === 'split' && at.splitLaid === 'saved'
  const result = splitSaved ? null : at.result
  const program = LIBRARY_NAME[programOf(contentId)]
  if (at.otherAudio)
    return {
      kind: 'otherAudio',
      tone: 'warn',
      icon: 'other',
      sentence: tr('editor.cues.grid.otherAudio', { program }),
    }
  if (at.gate !== null && at.gate !== 'editor.cues.grid.otherAudio') {
    const kind = CLOSED[at.gate]
    return {
      kind,
      tone: 'faint',
      icon: 'lock',
      sentence: tr(at.gate, { program }),
    }
  }
  if (at.measuring)
    return {
      kind: 'measuring',
      tone: 'faint',
      icon: 'working',
      sentence: sentence('measuring'),
    }
  if (result?.kind === 'fine' && !at.saveFailed)
    return { kind: 'on', tone: 'good', icon: 'check', sentence: sentence('on') }
  if (result?.kind === 'unmeasured' || (result === null && at.noKicks))
    return {
      kind: 'unmeasured',
      tone: 'faint',
      icon: 'ring',
      sentence: tr('editor.cues.gridBatch.unmeasured'),
    }
  // The adjusted grid is on screen but not in the program: told as done, the tick read as saved.
  // One on the beats already is the same when a save of it was not written.
  if ((result?.kind === 'adjusted' || result?.kind === 'fine') && at.saveFailed)
    return {
      kind: 'unsaved',
      tone: 'warn',
      icon: 'dot',
      sentence: at.saveFailed,
    }
  if (result?.kind === 'adjusted') {
    const { beforeMs, afterMs } = result
    // Only the figures there are, as the To review pill writes them. With no distance after,
    // the one before alone would read as where the grid is now.
    const told =
      afterMs === null
        ? sentence('adjustedBare')
        : beforeMs === null
          ? sentence('adjustedNow', { after: afterMs })
          : sentence('adjusted', { before: Math.round(beforeMs), after: afterMs })
    return { kind: 'adjusted', tone: 'accent', icon: 'check', sentence: told }
  }
  if (result?.kind === 'review') {
    const { reason } = result
    const told = gridAsideReason(tr, language, contentId, reason)
    if (reason.kind === 'noBetter' || reason.kind === 'editor')
      return {
        kind: reason.kind,
        tone: 'faint',
        icon: 'equal',
        sentence: told,
      }
    if (reason.kind === 'tempo')
      return {
        kind: 'tempo',
        tone: 'warn',
        icon: 'notEqual',
        sentence: told,
      }
    if (reason.kind === 'cueJump')
      return {
        kind: 'cueJump',
        tone: 'warn',
        icon: 'cue',
        sentence: told,
      }
    return {
      kind: 'split',
      tone: 'warn',
      icon: 'split',
      sentence: at.splitLaid === 'draft' ? tr('editor.cues.gridBatch.splitLaid') : told,
    }
  }
  if (typeof at.off === 'number') {
    const ms = Math.round(at.off)
    return {
      kind: 'off',
      tone: 'warn',
      icon: 'dot',
      sentence: sentence('off', { ms }),
    }
  }
  if (at.off === 'tempo')
    return {
      kind: 'offTempo',
      tone: 'warn',
      icon: 'notEqual',
      sentence: tr('trackList.gridTempo'),
    }
  return {
    kind: 'idle',
    tone: 'muted',
    icon: 'grid',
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
