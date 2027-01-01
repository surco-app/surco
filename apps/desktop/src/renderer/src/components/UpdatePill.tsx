import { CircleArrowUp } from 'lucide-react'
import type React from 'react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { type LineText, useActionLine } from '../lib/actionLine'
import { FailureRow, Mark } from './ActionLine'
import { PILL_ACTION, PILL_MENU_MAIN, PILL_WORDS, Pill } from './Pill'

// As keys, so what is on screen follows a change of language: the launch check can fail before
// the settings bring the DJ's.
interface UpdateFailure {
  text: LineText
  detail?: LineText
}

// The version already downloaded and what went wrong looking for one. Each is kept apart, so a
// check that fails never takes away the way to install what is ready.
export function UpdatePill(): React.JSX.Element | null {
  const { t: tr } = useTranslation()
  const line = useActionLine()
  const [version, setVersion] = useState<string | null>(null)
  const [failure, setFailure] = useState<UpdateFailure | null>(null)
  useEffect(() => {
    const failed = (found: UpdateFailure): void => {
      setFailure(found)
      line.announce(found.text)
    }
    const stops = [
      window.api.onUpdateDownloaded((ready) => {
        setVersion(ready)
        setFailure(null)
        line.announce({ key: 'update.ready', values: { version: ready } })
      }),
      window.api.onUpdateError((error) =>
        failed({ text: { key: 'update.failed' }, detail: error }),
      ),
      window.api.onUpdateCheckFailed((status) =>
        failed({
          text: { key: 'update.checkFailed' },
          ...(status && { detail: { key: 'update.checkStatus', values: { status } } }),
        }),
      ),
    ]
    return () => {
      for (const stop of stops) stop()
    }
  }, [line])

  if (!version && !failure) return null
  const read = (text: LineText): string =>
    typeof text === 'string' ? text : tr(text.key, text.values)
  const ready = version ? tr('update.ready', { version }) : ''
  const restart = (): void => void window.api.installUpdate()
  return (
    <Pill
      testid="update"
      tone={failure ? 'warn' : undefined}
      said={[failure ? read(failure.text) : '', ready].filter(Boolean).join(' · ')}
      actions={
        version && (
          <button
            type="button"
            data-testid="update-restart"
            onClick={restart}
            className={PILL_ACTION}
          >
            {tr('update.restart')}
          </button>
        )
      }
      menu={(close) => (
        <>
          {failure && (
            // Lined up with the sentence of the version below it.
            <div className="-mt-1.5 -ml-1.5">
              <FailureRow
                failure={{
                  text: failure.text,
                  detail: failure.detail && read(failure.detail),
                  action: {
                    label: { key: 'update.retry' },
                    run: () => {
                      close()
                      setFailure(null)
                      void window.api.checkForUpdates()
                    },
                  },
                }}
                onClose={() => setFailure(null)}
              />
            </div>
          )}
          {version && (
            <section className="py-2 first:pt-0 last:pb-0">
              <p className="truncate px-1.5 font-semibold text-fg">{ready}</p>
              <div className="mt-2 flex justify-end">
                <button
                  type="button"
                  data-testid="update-menu-restart"
                  onClick={restart}
                  className={PILL_MENU_MAIN}
                >
                  {tr('update.restart')}
                </button>
              </div>
            </section>
          )}
        </>
      )}
    >
      {failure ? (
        <Mark tone="warn" />
      ) : (
        <CircleArrowUp className="h-3.5 w-3.5" aria-hidden="true" />
      )}
      {version && <span className={`tabular-nums ${PILL_WORDS}`}>{version}</span>}
    </Pill>
  )
}
