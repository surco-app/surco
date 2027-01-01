import { useCallback, useEffect, useRef, useState } from 'react'
import type { UsbVolume, UsbVolumeList } from '../../../shared/types'
import { newlyMounted } from '../lib/usbExport'

const NONE: UsbVolume[] = []

// The sticks plugged in while Surco runs that hold an export, which is what a DJ refreshes
// before a gig. Each is offered until it is unplugged or dismissed, or nobody watches the sticks
// any more. With the chooser open, which lists it already, or an export going on, it is not.
export function useUsbOffers(
  volumes: UsbVolumeList | null,
  busy: boolean,
): { offers: UsbVolume[]; dismiss: (uuid: string) => void } {
  const [offers, setOffers] = useState<UsbVolume[]>(NONE)
  const seen = useRef<UsbVolume[] | null>(null)
  useEffect(() => {
    if (!volumes) {
      seen.current = null
      setOffers(NONE)
      return
    }
    const mounted = volumes.volumes
    const appeared = newlyMounted(seen.current, mounted).filter((v) => v.holder.by !== 'empty')
    seen.current = mounted
    setOffers((was) => {
      const still = was.filter((offer) => mounted.some((v) => v.uuid === offer.uuid))
      const next = busy ? NONE : [...still, ...appeared]
      return next.length === was.length && appeared.length === 0 ? was : next
    })
  }, [volumes, busy])
  const dismiss = useCallback(
    (uuid: string) => setOffers((was) => was.filter((offer) => offer.uuid !== uuid)),
    [],
  )
  return { offers, dismiss }
}
