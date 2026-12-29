import type { ProcessResult } from '../shared/types'

type Landed = Pick<ProcessResult, 'outputPath'> &
  Partial<
    Pick<ProcessResult, 'skipped' | 'musicLandedPath' | 'replacementLandedPath' | 'supersededPath'>
  >

// Where a conversion left its file. «Apple Music only» answers an empty outputPath, and names
// the copy Music keeps when it knows it.
export function landedPath(result: Landed): string | undefined {
  if (result.skipped) return undefined
  return result.outputPath || result.musicLandedPath || result.replacementLandedPath || undefined
}

export interface Replacements {
  note(job: { inputPath: string; replacesPath?: string }, result: Landed): void
  of(path: string): string | undefined
}

// Which file took the place of each one a conversion left behind. A format change retires the
// old file only once its check is ok, long after the job answered, and whoever listed it has
// to go on with the new one. Only for this session: nothing retires a file after a restart.
export function createReplacements(): Replacements {
  const byOld = new Map<string, string>()
  const nfc = (path: string): string => path.normalize('NFC')
  return {
    note: (job, result) => {
      const landed = landedPath(result)
      if (!landed) return
      for (const old of [job.inputPath, job.replacesPath, result.supersededPath])
        if (old && nfc(old) !== nfc(landed)) byOld.set(nfc(old), landed)
    },
    of: (path) => byOld.get(nfc(path)),
  }
}
