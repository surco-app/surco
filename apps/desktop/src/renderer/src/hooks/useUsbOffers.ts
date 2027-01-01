import { useCallback, useEffect, useRef, useState } from 'react'
import type { UsbVolume, UsbVolumeList } from '../../../shared/types'
import { newlyMounted } from '../lib/usbExport'

const NONE: UsbVolume[] = []

// The sticks plugged in while Surco runs that hold an export, which is what a DJ refreshes
// before a gig. Each is offered until it is unplugged or dismissed, or nobody watches the sticks
// any more. The chooser lists it already, so with it open it is not. One plugged in during an
// export waits for it to end.
export function useUsbOffers(
  volumes: UsbVolumeList | null,
  choosing: boolean,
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
      const next = choosing ? NONE : [...still, ...appeared]
      return next.length === was.length && appeared.length === 0 ? was : next
    })
  }, [volumes, choosing])
  const dismiss = useCallback(
    (uuid: string) => setOffers((was) => was.filter((offer) => offer.uuid !== uuid)),
    [],
  )
  return { offers, dismiss }
}
