import { SlidersHorizontal } from 'lucide-react'
import type React from 'react'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { RECORDER_DEFAULTS, type RecorderState } from '../../../shared/recorder'
import { useKeyedChange } from '../hooks/useKeyedChange'
import { useMenuEscape } from '../hooks/useMenuEscape'
import { FLOAT_SURFACE } from '../lib/floatSurface'
import { formatUpTo } from '../lib/numberFormat'
import { Select } from './Select'
import { Tooltip } from './Tooltip'
import { returnFocusTo } from './useFocusTrap'
import { ICON_BUTTON } from './vinylLabelStyles'

const OWN = 'own'
const USUAL = 'usual'
const CHOSEN = 'chosen'
const PICK = 'pick'

const nameOf = (path: string): string => path.split(/[/\\]/).filter(Boolean).pop() ?? path

// What an expert sets, behind one icon so that the window stays as simple for everybody else.
// It floats over the levels and hangs from the row it is in, which has to be `relative`.
export function RecorderOptions({ state }: { state: RecorderState }): React.JSX.Element {
  const { t: tr } = useTranslation()
  const { phase, options } = state
  const locked = phase !== 'listening' && phase !== 'off'
  const [open, setOpen] = useState(false)
  const keyed = useKeyedChange(open)
  const trigger = useRef<HTMLButtonElement>(null)
  const outside = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const close = (): void => {
    setOpen(false)
    returnFocusTo(trigger.current)
  }
  useMenuEscape(open, close)
  useEffect(() => {
    if (open) panel.current?.querySelector('button')?.focus()
  }, [open])
  // The vinyl label can start a recording too.
  useEffect(() => {
    if (locked) setOpen(false)
  }, [locked])

  const changed = (Object.keys(RECORDER_DEFAULTS) as (keyof typeof RECORDER_DEFAULTS)[]).some(
    (key) => options[key] !== RECORDER_DEFAULTS[key],
  )
  const label = tr(changed ? 'recorder.optionsChanged' : 'recorder.options')

  return (
    <div className="ml-auto shrink-0">
      <button
        ref={trigger}
        type="button"
        data-testid="recorder-options"
        data-changed={changed}
        disabled={locked}
        aria-label={label}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(true)}
        className={`${ICON_BUTTON} aria-expanded:text-accent data-[changed=true]:text-accent`}
      >
        <SlidersHorizontal className="h-4 w-4" aria-hidden="true" />
        {!open && <Tooltip label={label} />}
      </button>
      {open && (
        <>
          <button
            ref={outside}
            type="button"
            tabIndex={-1}
            data-testid="recorder-options-backdrop"
            aria-label={tr('common.close')}
            onClick={close}
            className="fixed inset-0 z-20 cursor-default"
          />
          <div
            ref={panel}
            role="dialog"
            data-testid="recorder-options-panel"
            data-bare={keyed}
            aria-label={tr('recorder.options')}
            // A press between the rows stays in here and does not close it.
            tabIndex={-1}
            onBlur={(e) => {
              const to = e.relatedTarget
              // The menu of a row is drawn outside, in the body.
              if (!to || e.currentTarget.contains(to) || to.closest('[data-menu]')) return
              // Left to its own click, which needs it still there.
              if (to !== outside.current) setOpen(false)
            }}
            className={`${FLOAT_SURFACE} animate-pop-flat absolute right-0 bottom-10 z-30 w-92 origin-bottom-right px-4 py-3 outline-none`}
          >
            <Row label={tr('recorder.start')}>
              <Select
                fullWidth
                label={tr('recorder.start')}
                testid="recorder-start"
                value={options.onSound ? 'sound' : 'press'}
                options={[
                  { value: 'press', label: tr('recorder.startPress') },
                  { value: 'sound', label: tr('recorder.startSound') },
                ]}
                onChange={(value) =>
                  void window.api.recorder.setOptions({ onSound: value === 'sound' })
                }
              />
            </Row>
            <Row label={tr('recorder.rate')}>
              <RateMenu state={state} />
            </Row>
            <Row label={tr('recorder.folder')}>
              <FolderMenu state={state} />
            </Row>
          </div>
        </>
      )}
    </div>
  )
}

function Row({ label, children }: { label: string; children: React.ReactNode }): React.JSX.Element {
  return (
    <div className="flex h-10 items-center gap-3 text-sm">
      <span aria-hidden="true" className="shrink-0 whitespace-nowrap">
        {label}
      </span>
      <div className="relative ml-auto w-52 shrink-0">{children}</div>
    </div>
  )
}

// Only the rates the input admits. One chosen for another input stays in sight, dimmed, as it
// still holds for that one.
function RateMenu({
  state: { inputs, input, options },
}: {
  state: RecorderState
}): React.JSX.Element {
  const { t: tr, i18n } = useTranslation()
  const device = inputs.find((i) => i.id === input)
  const offered = device?.rates ?? []
  const khz = (rate: number): string => `${formatUpTo(rate / 1000, 3, i18n.language)} kHz`
  const shown =
    options.rate === null || offered.includes(options.rate) ? offered : [...offered, options.rate]
  const own = tr('recorder.rateOwn')
  return (
    <Select
      fullWidth
      label={tr('recorder.rate')}
      testid="recorder-rate"
      // In sight even with nothing to choose, as every setting.
      disabled={options.rate === null && offered.every((rate) => rate === device?.rate)}
      value={options.rate === null ? OWN : String(options.rate)}
      options={[
        {
          value: OWN,
          label: device ? `${own} · ${khz(device.rate)}` : own,
          short: own,
          tail: device && `· ${khz(device.rate)}`,
        },
        ...shown
          .toSorted((a, b) => a - b)
          .map((rate) => ({
            value: String(rate),
            label: khz(rate),
            disabled: !offered.includes(rate),
          })),
      ]}
      onChange={(value) =>
        void window.api.recorder.setOptions({ rate: value === OWN ? null : Number(value) })
      }
    />
  )
}

function FolderMenu({
  state: { options, usualFolder },
}: {
  state: RecorderState
}): React.JSX.Element {
  const { t: tr } = useTranslation()
  const { folder } = options
  return (
    <>
      <Select
        fullWidth
        label={tr('recorder.folder')}
        testid="recorder-folder"
        value={folder === null ? USUAL : CHOSEN}
        options={[
          { value: USUAL, label: nameOf(usualFolder) },
          ...(folder === null
            ? []
            : [
                {
                  value: CHOSEN,
                  label: nameOf(folder),
                  row: () => ({
                    label: nameOf(folder),
                    node: <span className="h-5 max-w-72 flex-1 truncate">{nameOf(folder)}</span>,
                  }),
                },
              ]),
          { value: PICK, label: tr('recorder.pickFolder'), divided: true },
        ]}
        onChange={(value) => {
          if (value === PICK) void window.api.recorder.pickFolder()
          else if (value === USUAL) void window.api.recorder.setOptions({ folder: null })
        }}
      />
      <Tooltip label={folder ?? usualFolder} />
    </>
  )
}
