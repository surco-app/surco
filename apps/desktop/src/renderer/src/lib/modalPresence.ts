import { type RefObject, useSyncExternalStore } from 'react'

let openModals = 0
const listeners = new Set<() => void>()

function notify(): void {
  for (const listener of listeners) listener()
}

export function enterModal(): () => void {
  openModals += 1
  notify()
  return () => {
    openModals -= 1
    notify()
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function useModalOpen(): boolean {
  return useSyncExternalStore(subscribe, () => openModals > 0)
}

// Whether an open window covers this very place. A count of windows does not tell: a section at
// full window is one, and what it holds is in sight until another opens over it.
export function useBehindModal(ref: RefObject<Element | null>): boolean {
  return useSyncExternalStore(subscribe, () => !!ref.current?.closest('[inert]'))
}
