import { ipcMain } from 'electron'
import type { CueProfileRead, TasteTrack } from '../shared/cueProfile'
import { type CueRefusals, isRefusal } from './cueRefusals'
import type { CueTaste } from './cueTaste'

export function registerCueTasteIpc(host: {
  taste: CueTaste
  marked: () => number | Promise<number>
  learnFromEdits: () => boolean
  refusals: CueRefusals
}): void {
  ipcMain.handle(
    'cues:profile',
    async (): Promise<CueProfileRead> => ({
      profile: host.taste.profile(),
      edits: host.taste.edits(),
      marked: await host.marked(),
    }),
  )
  ipcMain.handle('cues:learn', () => host.taste.learn())
  ipcMain.handle('cues:recordEdit', (_e, track: TasteTrack) =>
    host.taste.record(track, host.learnFromEdits()),
  )
  ipcMain.handle('cues:forgetEdit', (_e, track: string) => host.taste.forget(track))
  ipcMain.handle('cues:refusals', () => host.refusals.refusals())
  ipcMain.handle('cues:refuse', (_e, r: unknown) => {
    if (isRefusal(r)) host.refusals.refuse(r)
  })
  ipcMain.handle('cues:forgetRefusals', (_e, rs: unknown) =>
    host.refusals.forgetRefusals(Array.isArray(rs) ? rs.filter(isRefusal) : []),
  )
}
