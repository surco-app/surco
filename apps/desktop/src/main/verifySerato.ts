import { extname } from 'node:path'
import type { PlaceCheck, VerifyDetailKey } from '../shared/verification'
import { seratoLibraryHas } from './seratoCrateEdits'
import type { SeratoLibraryRoot } from './seratoLibrary'
import { formatOf } from './verifyFile'

export interface SeratoExpect {
  from: string
  to: string
}

const check = (state: PlaceCheck['state'], key: VerifyDetailKey, format?: string): PlaceCheck => ({
  place: 'serato',
  state,
  detail: format ? { key, params: { format } } : { key },
})

// Only a replacement Serato was moving is checked here: its database has to name the new file
// and no longer the old one, or the retire flow finds the old file in use and keeps it.
export function checkSerato(roots: SeratoLibraryRoot[], list: SeratoExpect[]): PlaceCheck[] {
  let has: ReturnType<typeof seratoLibraryHas>
  try {
    has = seratoLibraryHas(roots)
    return list.map((e) => {
      if (e.from.normalize('NFC') !== e.to.normalize('NFC') && has(e.from))
        return check('mismatch', 'seratoStillOld', formatOf(extname(e.from)))
      if (!has(e.to)) return check('mismatch', 'seratoMissing')
      return check('ok', 'seratoOk', formatOf(extname(e.to)))
    })
  } catch {
    return list.map(() => check('unreadable', 'seratoUnreadable'))
  }
}
