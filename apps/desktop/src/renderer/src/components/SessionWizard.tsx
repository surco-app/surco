import type { TFunction } from 'i18next'
import type React from 'react'
import { useCallback, useEffect, useLayoutEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { camelotOf } from '../../../shared/camelot'
import { alternateGap } from '../../../shared/sessionBuild'
import type { PlaylistRole, SessionAnswers } from '../../../shared/sessionTypes'
import type { SourceNode, SourcePlaylistEntry } from '../../../shared/types'
import type { SessionRows } from '../hooks/useSessionRows'
import type { BuildResult } from '../hooks/useSessionRun'
import { PRIMARY_BUTTON } from '../lib/buttons'
import { panelDurationMs } from '../lib/motion'
import { toCandidates } from '../lib/sessionCandidates'
import { sessionPool } from '../lib/sessionRun'
import { libraryRoles, withoutSeparators } from '../lib/sessionTree'
import { ModalCloseButton, ModalHeader } from './ModalHeader'
import { ModalShell } from './ModalShell'
import {
  CharacterStep,
  DurationStep,
  isPresetMinutes,
  SourcesReach,
  SourcesStep,
  wholeMinutes,
} from './SessionWizardSteps'
import { flattenPlaylists } from './SourceTree'

const STEPS = ['duration', 'sources', 'character'] as const

function motionAllowed(): boolean {
  return (
    typeof window.matchMedia === 'function' &&
    !window.matchMedia('(prefers-reduced-motion: reduce)').matches
  )
}

type Problem = Exclude<BuildResult, 'built' | 'queued'>

const PROBLEM_TEXT: Record<Problem, string> = {
  empty: 'sessions.wizard.empty',
  refused: 'sessions.wizard.refused',
}

type Options = Pick<
  SessionAnswers,
  'alternate' | 'preferCombos' | 'tasteWeight' | 'surprise' | 'harmony'
>

export interface SessionDestination {
  kind: 'new' | 'fill' | 'replace'
  name: string
  where: string | null
}

function destinationText(destination: SessionDestination, tr: TFunction): string {
  if (destination.kind === 'fill')
    return tr('sessions.wizard.destinationFill', { name: destination.name })
  if (destination.kind === 'replace')
    return tr('sessions.wizard.destinationReplace', { name: destination.name })
  return destination.where
    ? tr('sessions.wizard.destinationNewIn', { name: destination.name, where: destination.where })
    : tr('sessions.wizard.destinationNew', { name: destination.name })
}

export function SessionWizard({
  tree,
  roles: savedRoles = {},
  initial,
  rows,
  destination,
  onClose,
  onBuild,
}: {
  tree: readonly SourceNode[]
  roles?: Readonly<Record<string, PlaylistRole>>
  initial: SessionAnswers
  rows: SessionRows
  destination: SessionDestination
  onClose: () => void
  onBuild: (
    answers: SessionAnswers,
    roles: Readonly<Record<string, PlaylistRole>>,
  ) => Promise<BuildResult>
}): React.JSX.Element {
  const { t: tr } = useTranslation()
  const [step, setStep] = useState(0)
  const [moved, setMoved] = useState<'forward' | 'back' | null>(null)
  const [shown, setShown] = useState(step)
  const [leaving, setLeaving] = useState<{
    step: number
    toward: 'leading' | 'trailing'
  } | null>(null)
  if (shown !== step) {
    setShown(step)
    setLeaving(
      motionAllowed() ? { step: shown, toward: moved === 'back' ? 'trailing' : 'leading' } : null,
    )
  }
  const [minutes, setMinutes] = useState(initial.minutes)
  const [custom, setCustom] = useState<string | null>(
    isPresetMinutes(initial.minutes) ? null : String(initial.minutes),
  )
  const [roles, setRoles] = useState<Record<string, PlaylistRole>>({ ...savedRoles })
  const usable = useMemo(() => withoutSeparators(tree), [tree])
  const names = useMemo(
    () => new Map(flattenPlaylists([...usable]).map((p) => [p.node.id, p.node.name])),
    [usable],
  )
  const [onlyChosen, setOnlyChosen] = useState(false)
  const [sources, setSources] = useState<string[]>(() => {
    return initial.sources.filter((id) => names.has(id) && savedRoles[id] !== undefined)
  })
  const [freshShare, setFreshShare] = useState(initial.freshShare)
  const [playMinutes, setPlayMinutes] = useState(initial.playMinutes)
  const [options, setOptions] = useState<Options>({
    alternate: initial.alternate,
    preferCombos: initial.preferCombos,
    tasteWeight: initial.tasteWeight,
    surprise: initial.surprise,
    harmony: initial.harmony,
  })
  const [loaded, setLoaded] = useState<ReadonlyMap<string, readonly SourcePlaylistEntry[]>>(
    new Map(),
  )
  const [reading, setReading] = useState(false)
  const [building, setBuilding] = useState(false)
  const [problem, setProblem] = useState<Problem | null>(null)
  const focusHeading = useCallback((el: HTMLHeadingElement | null) => el?.focus(), [])

  const pick = (id: string, role: PlaylistRole | null): void => {
    setRoles((prev) => {
      const next = { ...prev }
      if (role) next[id] = role
      else delete next[id]
      return next
    })
    setSources((prev) =>
      role ? (prev.includes(id) ? prev : [...prev, id]) : prev.filter((other) => other !== id),
    )
  }

  const pickMany = (picks: Readonly<Record<string, PlaylistRole | null>>): void => {
    setRoles((prev) => {
      const next = { ...prev }
      for (const [id, role] of Object.entries(picks)) {
        if (role) next[id] = role
        else delete next[id]
      }
      return next
    })
    setSources((prev) => {
      const kept = prev.filter((id) => picks[id] !== null)
      const added = Object.entries(picks)
        .filter(([id, role]) => role !== null && !kept.includes(id))
        .map(([id]) => id)
      return [...kept, ...added]
    })
  }

  const current = STEPS[step]
  const last = step === STEPS.length - 1
  const minutesValid = custom === null || wholeMinutes(custom) !== null
  const blocked =
    reading ||
    (current === 'duration' && !minutesValid) ||
    (current === 'sources' && sources.length === 0)

  const hasKeys = sources.some((id) =>
    (loaded.get(id) ?? []).some((entry) => camelotOf(entry.meta.key) !== null),
  )
  const hasNew = useMemo(
    () =>
      toCandidates(
        sources.map((id) => ({ role: roles[id] ?? 'any', entries: loaded.get(id) ?? [] })),
      ).some((track) => track.fresh),
    [sources, roles, loaded],
  )
  const tracks = Math.ceil(minutes / playMinutes)
  const gap = useMemo(
    () =>
      alternateGap(
        sessionPool({
          sources: sources.map((id) => ({
            role: roles[id] ?? 'any',
            entries: loaded.get(id) ?? [],
          })),
          chosen: sources,
          rows: loaded,
          library: libraryRoles(tree),
        }),
        tracks,
      ),
    [sources, roles, loaded, tree, tracks],
  )
  const unreadable = sources
    .filter((id) => rows.failed.includes(id))
    .map((id) => names.get(id) ?? id)

  const advance = async (): Promise<void> => {
    const ids = current === 'sources' ? sources : []
    if (ids.length > 0) {
      setReading(true)
      const got = await rows.load(ids)
      setLoaded((prev) => new Map([...prev, ...got]))
      setReading(false)
    }
    setMoved('forward')
    setStep((s) => s + 1)
  }

  const build = async (): Promise<void> => {
    setBuilding(true)
    setProblem(null)
    const chosenRoles: Record<string, PlaylistRole> = {}
    for (const id of sources) {
      const role = roles[id]
      if (role) chosenRoles[id] = role
    }
    const result = await onBuild(
      {
        minutes,
        playMinutes,
        sources,
        freshShare,
        preferCombos: options.preferCombos,
        harmony: hasKeys ? options.harmony : 'free',
        tasteWeight: options.tasteWeight,
        alternate: options.alternate,
        surprise: options.surprise,
      },
      chosenRoles,
    )
    setBuilding(false)
    setProblem(result === 'built' || result === 'queued' ? null : result)
  }

  useEffect(() => {
    if (!leaving) return
    const ms = panelDurationMs()
    const timer = setTimeout(() => setLeaving(null), ms)
    return () => clearTimeout(timer)
  }, [leaving])

  // Rebound at commit, not after paint: a key pressed once a step shows must read that step,
  // or ⌘Enter on the freshly shown last step steps past it instead of building.
  useLayoutEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Enter' || !(e.metaKey || e.ctrlKey)) return
      e.preventDefault()
      if (last) {
        if (!building) void build()
      } else if (!blocked) void advance()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  return (
    <ModalShell
      onClose={onClose}
      backdropTestId="session-wizard-backdrop"
      dialogTestId="session-wizard-dialog"
      labelledBy="session-wizard-title"
      className="flex w-[640px] max-w-[calc(100vw-32px)] flex-col rounded-2xl border border-[var(--color-line-strong)] bg-[var(--color-panel)] p-6"
    >
      <ModalHeader
        id="session-wizard-title"
        title={tr('sessions.wizard.title')}
        below={
          <ol
            aria-label={tr('sessions.wizard.step', { current: step + 1, total: STEPS.length })}
            className="mt-2 flex items-center gap-3 text-label text-fg-faint"
          >
            {STEPS.map((id, i) => (
              <li
                key={id}
                aria-current={i === step ? 'step' : undefined}
                className={`flex items-center gap-1.5 ${i === step ? 'text-fg' : ''}`}
              >
                <span
                  className={`size-1.5 rounded-full ${
                    i === step
                      ? 'bg-[var(--color-accent)]'
                      : i < step
                        ? 'bg-[var(--color-accent)] opacity-50'
                        : 'bg-[var(--color-line-strong)]'
                  }`}
                />
                {i < step ? (
                  <button
                    type="button"
                    data-testid={`session-wizard-step-${id}`}
                    onClick={() => {
                      setMoved('back')
                      setStep(i)
                    }}
                    className="press rounded text-fg-dim underline-offset-2 hover:text-[var(--color-accent)] hover:underline"
                  >
                    {tr(`sessions.wizard.steps.${id}`)}
                  </button>
                ) : (
                  tr(`sessions.wizard.steps.${id}`)
                )}
              </li>
            ))}
          </ol>
        }
      >
        <ModalCloseButton testid="session-wizard-close" onClose={onClose} />
      </ModalHeader>
      <div
        data-testid="session-wizard-body"
        className="-mx-6 grid min-h-0 flex-1 grid-cols-1 overflow-y-auto px-6"
      >
        {STEPS.map((id, i) => {
          const isCurrent = i === step
          if (!isCurrent && i !== leaving?.step) return null
          return (
            <div
              key={id}
              data-testid={isCurrent ? 'session-wizard-page' : 'session-wizard-page-leaving'}
              data-step={id}
              data-enter={
                isCurrent && moved ? (moved === 'forward' ? 'trailing' : 'leading') : undefined
              }
              data-exit={isCurrent ? undefined : leaving?.toward}
              aria-hidden={isCurrent ? undefined : true}
              inert={!isCurrent}
              onTransitionEnd={(e) => {
                if (!isCurrent && e.target === e.currentTarget) setLeaving(null)
              }}
              className="wizard-step col-start-1 row-start-1"
            >
              <h3
                ref={isCurrent ? focusHeading : undefined}
                id={isCurrent ? 'session-wizard-step-title' : undefined}
                data-testid="session-wizard-step-title"
                tabIndex={-1}
                className="mb-3 text-sm font-semibold outline-none"
              >
                {tr(`sessions.wizard.${id}.heading`)}
              </h3>
              {i >= 2 && unreadable.length > 0 && (
                <p data-testid="session-wizard-load-failed" className="mb-3 text-xs text-warn">
                  {tr('sessions.wizard.loadFailed', { names: unreadable.join(', ') })}
                </p>
              )}
              <div className="min-h-[480px]">
                {id === 'duration' && (
                  <DurationStep
                    minutes={minutes}
                    custom={custom}
                    onPreset={(value) => {
                      setMinutes(value)
                      setCustom(null)
                    }}
                    onCustomOpen={() => setCustom((text) => text ?? String(minutes))}
                    onCustomText={(text) => {
                      setCustom(text)
                      const value = wholeMinutes(text)
                      if (value !== null) setMinutes(value)
                    }}
                    playMinutes={playMinutes}
                    onPlayMinutes={setPlayMinutes}
                  />
                )}
                {id === 'sources' && (
                  <SourcesStep
                    tree={usable}
                    roles={roles}
                    sources={sources}
                    onPick={pick}
                    onPickMany={pickMany}
                    only={onlyChosen}
                    onOnly={setOnlyChosen}
                  />
                )}
                {id === 'character' && (
                  <CharacterStep
                    options={options}
                    hasKeys={hasKeys}
                    hasNew={hasNew}
                    hasMixed={sources.some((id) => roles[id] === 'any')}
                    gap={gap}
                    tracks={tracks}
                    freshShare={freshShare}
                    onFreshShare={setFreshShare}
                    onChange={(patch) => setOptions((prev) => ({ ...prev, ...patch }))}
                  />
                )}
                {i === STEPS.length - 1 && (
                  <p data-testid="session-wizard-destination" className="mt-3 text-xs text-fg-dim">
                    {destinationText(destination, tr)}
                  </p>
                )}
              </div>
            </div>
          )
        })}
      </div>
      {problem && (
        <p
          data-testid={`session-wizard-${problem}`}
          role="status"
          className="mt-3 text-xs text-warn"
        >
          {tr(PROBLEM_TEXT[problem])}
        </p>
      )}
      <div
        data-testid="session-wizard-footer"
        className="mt-5 flex items-center justify-between gap-4"
      >
        {current === 'sources' ? (
          <SourcesReach
            tree={usable}
            sources={sources}
            minutes={minutes}
            playMinutes={playMinutes}
          />
        ) : (
          <span />
        )}
        <div className="flex shrink-0 items-center gap-2">
          {step > 0 && (
            <button
              type="button"
              data-testid="session-wizard-back"
              onClick={() => {
                setMoved('back')
                setStep((s) => s - 1)
              }}
              className="press rounded-lg border border-[var(--color-line-strong)] px-4 py-2 text-sm font-medium hover:bg-[var(--color-hover)]"
            >
              {tr('sessions.wizard.back')}
            </button>
          )}
          {last ? (
            <button
              type="button"
              data-testid="session-wizard-build"
              disabled={building}
              aria-busy={building}
              onClick={build}
              className={PRIMARY_BUTTON}
            >
              <SteadyLabel
                testid="session-wizard-build"
                words={['sessions.wizard.build', 'sessions.wizard.building']}
                shown={building ? 1 : 0}
              />
            </button>
          ) : (
            <button
              type="button"
              data-testid="session-wizard-next"
              disabled={blocked}
              onClick={advance}
              className={PRIMARY_BUTTON}
            >
              <SteadyLabel
                testid="session-wizard-next"
                words={['sessions.wizard.next', 'sessions.wizard.loading']}
                shown={reading ? 1 : 0}
              />
            </button>
          )}
        </div>
      </div>
    </ModalShell>
  )
}

// A button's words idle and at work, unseen in one cell: the footer's main button sits at the
// right, so a press that changed its length moved Back beside it under the pointer.
function SteadyLabel({
  testid,
  words,
  shown,
}: {
  testid: string
  words: readonly [string, string]
  shown: 0 | 1
}): React.JSX.Element {
  const { t: tr } = useTranslation()
  return (
    <span className="grid justify-items-center">
      {words.map((key) => (
        <span
          key={key}
          data-testid={`${testid}-sizer`}
          aria-hidden="true"
          className="invisible [grid-area:1/1]"
        >
          {tr(key)}
        </span>
      ))}
      <span data-testid={`${testid}-label`} className="[grid-area:1/1]">
        {tr(words[shown])}
      </span>
    </span>
  )
}
