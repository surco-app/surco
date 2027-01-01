import { type RefObject, useEffect } from 'react'
import type { UsbVolumeList } from '../../../shared/types'
import { endedWell } from '../lib/usbExport'
import { type UsbExportStore, usbExportStore } from '../lib/usbExportStore'

// An export that ended well says that its stick can be ejected, so it goes once it is out.
// `target` is the stick of the last export, null for a folder. What was left out of it stays
// until the DJ opens it, and with its window open the result is on screen, which forgets it as it
// closes.
export function useEjectedExport(
  volumes: UsbVolumeList | null,
  target: RefObject<string | null>,
  windowOpen: boolean,
  store: UsbExportStore = usbExportStore,
): void {
  useEffect(() => {
    if (windowOpen || !volumes || !target.current || !endedWell(store.getState())) return
    if (!volumes.volumes.some((v) => v.uuid === target.current)) store.dispatch({ type: 'reset' })
  }, [volumes, target, windowOpen, store])
}
