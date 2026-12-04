import { useEffect } from 'react'
import { CLOSE_NOW, onAppliesLater } from '../lib/appliesLater'
import type { AppStore } from '../lib/appStore'
import { LIBRARY_NAME } from '../lib/reviewLibraries'
import { dismissToast, pushToast } from '../lib/toastQueue'

export function useAppliesLaterToasts(store: AppStore): void {
  useEffect(
    () =>
      onAppliesLater((program) => {
        const id = pushToast(store, {
          key: `applies-later-${program}`,
          tone: 'neutral',
          message: { key: 'notices.appliesLater', values: { program: LIBRARY_NAME[program] } },
          ...(CLOSE_NOW.has(program) && {
            action: {
              label: { key: 'notices.closeNow' },
              onAction: () => {
                dismissToast(store, id)
                void window.api.dj.quitProgram(program)
              },
            },
          }),
          duration: 8000,
          testid: `applies-later-${program}`,
        })
      }),
    [store],
  )
}
