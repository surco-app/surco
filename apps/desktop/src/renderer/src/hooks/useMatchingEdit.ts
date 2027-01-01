import { useQueryClient } from '@tanstack/react-query'
import { useCallback } from 'react'
import type { RekordboxEditResult } from '../../../shared/types'
import { askToApply } from '../lib/appliesLater'
import { tellEdit } from '../lib/editRefused'
import { MATCHING_PAIRS_QUERY } from './useMatchingPathPairs'

export type MatchingAction = 'add' | 'remove'

export interface MatchingEdit {
  pair: [string, string] | null
  label: string
  paths: [string, string] | null
}

export function useMatchingEdits(): (
  action: MatchingAction,
  edits: MatchingEdit[],
) => Promise<RekordboxEditResult> {
  const finish = useMatchingFinish()
  return useCallback(
    async (action, edits) => {
      const inRekordbox = edits.flatMap(({ pair, label }) => (pair ? [{ pair, label }] : []))
      let result: RekordboxEditResult = { applied: true }
      let telling: RekordboxEditResult | null = null
      try {
        if (inRekordbox.length > 0) await askToApply(['rekordbox'])
        const written =
          inRekordbox.length > 0
            ? await window.api.dj.matchAll('rekordbox', action, inRekordbox)
            : []
        const kept: [string, string][] = []
        let at = 0
        for (const { pair, paths } of edits) {
          if (pair) result = written[at++]
          if (!telling && notable(result)) telling = result
          if (!refused(result) && paths) kept.push(paths)
        }
        if (action === 'remove') await window.api.removeMatchingPairs(kept)
        else for (const [a, b] of kept) await window.api.addMatchingPair(a, b)
      } catch {
        result = { applied: false, reason: 'write-failed' }
      }
      return finish(inRekordbox.length > 0, telling ?? result)
    },
    [finish],
  )
}

export interface MatchingStep {
  action: MatchingAction
  pair: [string, string] | null
  label: string
  paths: [string, string] | null
}

export function useMatchingSteps(): (
  steps: MatchingStep[],
  undoable?: boolean,
  onApplied?: (step: MatchingStep) => void,
) => Promise<RekordboxEditResult> {
  const finish = useMatchingFinish()
  return useCallback(
    async (steps, undoable = false, onApplied) => {
      const inRekordbox = steps.some((s) => s.pair)
      let result: RekordboxEditResult = { applied: true }
      let telling: RekordboxEditResult | null = null
      try {
        // An undoable edit's own Undo notice is the one line about it, so it skips the
        // waiting notice askToApply would raise; nothing else depends on its answer.
        if (inRekordbox && !undoable) await askToApply(['rekordbox'])
        for (const step of steps) {
          const { action, pair, label, paths } = step
          if (pair) result = await window.api.dj.match('rekordbox', action, pair, label)
          if (!telling && notable(result)) telling = result
          if (refused(result)) break
          if (paths) {
            const [a, b] = paths
            await (action === 'add'
              ? window.api.addMatchingPair(a, b)
              : window.api.removeMatchingPair(a, b))
          }
          if (!pair || result.applied || 'queued' in result) onApplied?.(step)
        }
      } catch {
        result = { applied: false, reason: 'write-failed' }
      }
      return finish(inRekordbox, telling ?? result, undoable)
    },
    [finish],
  )
}

function useMatchingFinish(): (
  inRekordbox: boolean,
  result: RekordboxEditResult,
  undoable?: boolean,
) => Promise<RekordboxEditResult> {
  const queryClient = useQueryClient()
  return useCallback(
    async (inRekordbox, result, undoable = false) => {
      void queryClient.invalidateQueries({ queryKey: MATCHING_PAIRS_QUERY })
      if (!inRekordbox) return result
      // Not awaited: an undo that waited for the open list to be read again would hold the rest.
      void queryClient.invalidateQueries({ queryKey: ['source-tree', 'rekordbox'] })
      void queryClient.invalidateQueries({ queryKey: ['source-playlist', 'rekordbox'] })
      // The caller's Undo notice says what happened, and that it can be taken back while it
      // waits; the line about rekordbox being open would only cover it.
      if (!(undoable && 'queued' in result)) tellEdit('rekordbox', result)
      return result
    },
    [queryClient],
  )
}

function refused(result: RekordboxEditResult): boolean {
  return !result.applied && !('queued' in result) && result.reason !== 'nothing-to-add'
}

function notable(result: RekordboxEditResult): boolean {
  return !result.applied && ('queued' in result || result.reason !== 'nothing-to-add')
}

export function useMatchingEdit(): (
  action: MatchingAction,
  pair: [string, string] | null,
  label: string,
  paths: [string, string] | null,
  undoable?: boolean,
) => Promise<RekordboxEditResult> {
  const runSteps = useMatchingSteps()
  return useCallback(
    (action, pair, label, paths, undoable) => runSteps([{ action, pair, label, paths }], undoable),
    [runSteps],
  )
}
