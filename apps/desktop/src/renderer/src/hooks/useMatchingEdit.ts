import { useQueryClient } from '@tanstack/react-query'
import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import type { RekordboxEditResult } from '../../../shared/types'
import { announceAppliesLater, askToApply } from '../lib/appliesLater'
import { refusalKey } from '../lib/playlistEdits'
import { MATCHING_PAIRS_QUERY } from './useMatchingPathPairs'

export type MatchingAction = 'add' | 'remove'

export interface MatchingEdit {
  pair: [string, string] | null
  label: string
  paths: [string, string] | null
}

export function useMatchingEdits(
  notify: (text: string, tone: 'neutral' | 'danger') => void,
): (action: MatchingAction, edits: MatchingEdit[]) => Promise<RekordboxEditResult> {
  const finish = useMatchingFinish(notify)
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
      return finish(inRekordbox.length > 0, action === 'add', telling ?? result)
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

export function useMatchingSteps(
  notify: (text: string, tone: 'neutral' | 'danger') => void,
): (
  steps: MatchingStep[],
  undoable?: boolean,
  onApplied?: (step: MatchingStep) => void,
) => Promise<RekordboxEditResult> {
  const finish = useMatchingFinish(notify)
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
      return finish(
        inRekordbox,
        steps.some((s) => s.action === 'add'),
        telling ?? result,
        undoable,
      )
    },
    [finish],
  )
}

function useMatchingFinish(
  notify: (text: string, tone: 'neutral' | 'danger') => void,
): (
  inRekordbox: boolean,
  adds: boolean,
  result: RekordboxEditResult,
  undoable?: boolean,
) => Promise<RekordboxEditResult> {
  const queryClient = useQueryClient()
  const { t: tr } = useTranslation()
  return useCallback(
    async (inRekordbox, adds, result, undoable = false) => {
      void queryClient.invalidateQueries({ queryKey: MATCHING_PAIRS_QUERY })
      if (!inRekordbox) {
        if (adds) notify(tr('sources.matchingSaved'), 'neutral')
        return result
      }
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['source-tree', 'rekordbox'] }),
        queryClient.invalidateQueries({ queryKey: ['source-playlist', 'rekordbox'] }),
      ])
      // The caller's Undo notice says what happened, and that it can be taken back while it
      // waits; the line about rekordbox being open would only cover it.
      if (!(undoable && 'queued' in result)) notifyResult(result, adds, notify, tr)
      return result
    },
    [queryClient, tr, notify],
  )
}

function refused(result: RekordboxEditResult): boolean {
  return !result.applied && !('queued' in result) && result.reason !== 'nothing-to-add'
}

function notable(result: RekordboxEditResult): boolean {
  return !result.applied && ('queued' in result || result.reason !== 'nothing-to-add')
}

function notifyResult(
  result: RekordboxEditResult,
  added: boolean,
  notify: (text: string, tone: 'neutral' | 'danger') => void,
  tr: (key: string) => string,
): void {
  if (!result.applied && 'queued' in result) announceAppliesLater('rekordbox')
  else if (!result.applied && result.reason !== 'nothing-to-add')
    notify(
      tr(refusalKey(result.reason)),
      result.reason === 'cancelled' || result.reason === 'rekordbox-running' ? 'neutral' : 'danger',
    )
  else if (result.applied && added) notify(tr('sources.matchingAdded'), 'neutral')
}

export function useMatchingEdit(
  notify: (text: string, tone: 'neutral' | 'danger') => void,
): (
  action: MatchingAction,
  pair: [string, string] | null,
  label: string,
  paths: [string, string] | null,
  undoable?: boolean,
) => Promise<RekordboxEditResult> {
  const runSteps = useMatchingSteps(notify)
  return useCallback(
    (action, pair, label, paths, undoable) => runSteps([{ action, pair, label, paths }], undoable),
    [runSteps],
  )
}
