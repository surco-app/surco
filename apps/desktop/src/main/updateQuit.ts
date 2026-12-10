// How a quit for an update is started again after Surco held it (the quit guard's dialog, or a
// write it waited for). Squirrel.Mac installs only on the quit it runs itself, so macOS goes
// through quitAndInstall again. Elsewhere electron-updater already spawned the installer on the
// first call and ignores a second one, so a plain quit is what lets the installer go on.
export function restartIntoUpdate(
  platform: NodeJS.Platform,
  deps: { quitAndInstall: () => void; quit: () => void },
): () => void {
  return platform === 'darwin' ? deps.quitAndInstall : deps.quit
}
