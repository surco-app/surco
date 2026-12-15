import type { QueryClient } from '@tanstack/react-query'
import { useSyncExternalStore } from 'react'
import type { AutoMarkTarget } from './cueAutoMark'
import {
  adjustGrids,
  type GridBatchSettings,
  keepGridAsides,
  saveAdjustedGrids,
} from './cueGridBatch'
import type { TwinSettings } from './cueTwins'

export interface GridBatchRun {
  index: number
  total: number
  label: string
}

// Kept here and not in the block: the block mounts anew every time the selection is left and
// come back to, and a batch off a NAS goes on for minutes meanwhile.
let run: GridBatchRun | null = null
let running: Promise<{ saved: boolean | null }> | null = null
const listeners = new Set<() => void>()

function tell(next: GridBatchRun | null): void {
  run = next
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function useGridBatchRun(): GridBatchRun | null {
  return useSyncExternalStore(subscribe, () => run)
}

// Adjusts and then saves what it adjusted. Called while a run goes on, it answers with that
// run: a second one would adjust and save the same tracks on top of the first.
export function runGridBatch(
  client: QueryClient,
  targets: AutoMarkTarget[],
  settings: GridBatchSettings & TwinSettings,
): Promise<{ saved: boolean | null }> {
  if (running) return running
  if (targets.length === 0) return Promise.resolve({ saved: null })
  const total = targets.length
  tell({ index: 0, total, label: targets[0].label })
  const mine = (async () => {
    try {
      await adjustGrids(client, targets, settings, (index, target) =>
        tell({ index, total, label: target.label }),
      )
      await keepGridAsides(targets)
      return { saved: await saveAdjustedGrids(client, targets, settings) }
    } finally {
      running = null
      tell(null)
    }
  })()
  running = mine
  return mine
}
