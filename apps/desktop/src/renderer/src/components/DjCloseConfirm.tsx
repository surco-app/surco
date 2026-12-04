import type React from 'react'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { DjConfirmClose } from '../../../shared/djApi'
import { ConfirmDialog } from './ConfirmDialog'
import { ModalExit } from './ModalShell'

// The main process's "close the DJ program?" question, asked in Surco's own dialog. Two
// programs can ask at once, so questions wait in line and each gets exactly one answer.
export function DjCloseConfirm(): React.JSX.Element {
  const [queue, setQueue] = useState<DjConfirmClose[]>([])
  const answered = useRef(new Set<number>())
  const current = queue[0]

  useEffect(() => window.api.dj.onConfirmClose((question) => setQueue((q) => [...q, question])), [])

  // ConfirmDialog closes right after confirming, so the second call of a confirm is dropped.
  const answer = useCallback((id: number, confirmed: boolean): void => {
    if (answered.current.has(id)) return
    answered.current.add(id)
    window.api.dj.answerConfirmClose(id, confirmed)
    setQueue((q) => q.filter((question) => question.id !== id))
  }, [])

  const currentId = current?.id
  useEffect(() => {
    if (currentId === undefined) return
    // Capture and stop, so this Escape only answers the question and never also closes
    // whatever dialog the write came from.
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return
      e.stopPropagation()
      answer(currentId, false)
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [currentId, answer])

  return (
    <ModalExit>
      {current && (
        <ConfirmDialog
          key={current.id}
          title={current.title}
          message={current.message}
          confirmLabel={current.confirmLabel}
          cancelLabel={current.cancelLabel}
          backdropCloses={false}
          onConfirm={() => answer(current.id, true)}
          onClose={() => answer(current.id, false)}
        />
      )}
    </ModalExit>
  )
}
