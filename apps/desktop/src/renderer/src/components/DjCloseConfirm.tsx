import type React from 'react'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { DjConfirmClose } from '../../../shared/djApi'
import { ConfirmDialog } from './ConfirmDialog'
import { ModalExit } from './ModalShell'

let showing = false

// Saving cues from the quit dialog can raise this question on top of it, and Escape then
// belongs to the question on top.
export const djCloseQuestionShowing = (): boolean => showing

// The main process's "close the DJ program?" question, asked in Surco's own dialog. Two
// programs can ask at once, so questions wait in line and each gets exactly one answer.
export function DjCloseConfirm(): React.JSX.Element {
  const [queue, setQueue] = useState<DjConfirmClose[]>([])
  const answered = useRef(new Set<number>())
  const current = queue[0]

  useEffect(() => window.api.dj.onConfirmClose((question) => setQueue((q) => [...q, question])), [])
  useEffect(
    () =>
      window.api.dj.onConfirmCloseWithdrawn((id) => {
        answered.current.add(id)
        setQueue((q) => q.filter((question) => question.id !== id))
      }),
    [],
  )

  // ConfirmDialog closes right after confirming, so the second call of a confirm is dropped.
  const answer = useCallback((id: number, confirmed: boolean): void => {
    if (answered.current.has(id)) return
    answered.current.add(id)
    window.api.dj.answerConfirmClose(id, confirmed)
    setQueue((q) => q.filter((question) => question.id !== id))
  }, [])

  const currentId = useRef<number | undefined>(undefined)
  currentId.current = current?.id
  showing = current !== undefined
  useEffect(
    () => () => {
      showing = false
    },
    [],
  )
  // Listening from mount, before any sheet that adds its own capture listener on window
  // once opened, lets stopImmediatePropagation keep those from running. So one Escape
  // answers only the question and never also closes the sheet the write came from.
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      const id = currentId.current
      if (e.key !== 'Escape' || id === undefined) return
      e.preventDefault()
      e.stopImmediatePropagation()
      answer(id, false)
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [answer])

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
