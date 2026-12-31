import { dialog, ipcMain } from 'electron'
import { errorWithKey } from '../shared/errorKeys'
import type { Settings } from '../shared/types'
import { analysisCacheStats, clearAnalysisCache } from './analysisCache'
import type { MenuT } from './i18n'
import { configDirHasSettings, defaultConfigDir, getConfigDir, setConfigDir } from './settings'

// Where the settings live, and the analysis cache whose size Settings shows beside it.
export function registerSettingsFolderIpc(deps: {
  menuT: () => MenuT
  forRenderer: (settings: Settings) => Settings
}): void {
  ipcMain.handle('settings:getConfigDir', () => getConfigDir())
  ipcMain.handle('settings:defaultConfigDir', () => defaultConfigDir())
  // Switching the settings folder takes effect immediately (no Save step): it moves
  // where settings.json lives, returning the settings now in effect from that folder.
  const pickedConfigDirs = new Set<string>()
  ipcMain.handle('settings:setConfigDir', (_e, dir: string | null) => {
    if (dir !== null && !pickedConfigDirs.has(dir)) throw errorWithKey('pathNotAllowed')
    return deps.forRenderer(setConfigDir(dir))
  })

  ipcMain.handle('cache:stats', () => analysisCacheStats())
  ipcMain.handle('cache:clear', () => clearAnalysisCache())

  ipcMain.handle('settings:configDirHasSettings', (_e, dir: string) => {
    if (!pickedConfigDirs.has(dir)) throw errorWithKey('pathNotAllowed')
    return configDirHasSettings(dir)
  })

  ipcMain.handle('dialog:pickConfigDir', async () => {
    const { canceled, filePaths } = await dialog.showOpenDialog({
      title: deps.menuT()('dialogConfigDir'),
      properties: ['openDirectory', 'createDirectory'],
    })
    if (canceled) return null
    pickedConfigDirs.add(filePaths[0])
    return filePaths[0]
  })
}
