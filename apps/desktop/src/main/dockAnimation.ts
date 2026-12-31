import { app, ipcMain, type NativeImage, nativeImage } from 'electron'
import { parseDockFrames } from './dockFrames'

// Dock playing animation (macOS): the renderer rasterizes the icon frames — main
// has no DOM to render the SVG — and reports the <audio> element's play/pause.
let dockFrames: NativeImage[] = []
let dockResting: NativeImage | null = null
let dockPlaying = false
let dockTimer: NodeJS.Timeout | null = null

function syncDockAnimation(): void {
  const wasAnimating = dockTimer !== null
  if (dockTimer) {
    clearInterval(dockTimer)
    dockTimer = null
  }
  if (dockPlaying && dockFrames.length > 0) {
    let frame = 0
    dockTimer = setInterval(() => {
      app.dock?.setIcon(dockFrames[frame])
      frame = (frame + 1) % dockFrames.length
    }, 100)
  } else if (wasAnimating && dockResting) {
    // Restore only after having animated, so the shipped .icns stays untouched
    // until the player is first used.
    app.dock?.setIcon(dockResting)
  }
}

export function stopDockAnimation(): void {
  dockPlaying = false
  syncDockAnimation()
}

export function registerDockIpc(): void {
  ipcMain.on('dock:frames', (_e, payload: unknown) => {
    const parsed = parseDockFrames(payload)
    if (!parsed) return
    dockResting = nativeImage.createFromDataURL(parsed.resting)
    dockFrames = parsed.frames.map((frame) => nativeImage.createFromDataURL(frame))
    // Frames can land after the first play already started (they rasterize async),
    // so apply the current state instead of waiting for the next play/pause.
    syncDockAnimation()
  })

  ipcMain.on('dock:playing', (_e, playing: boolean) => {
    // Re-sending the current state must not restart the cycle mid-loop (switching
    // tracks while playing re-fires 'play' without an intervening pause).
    if (playing === dockPlaying) return
    dockPlaying = playing
    syncDockAnimation()
  })
}
