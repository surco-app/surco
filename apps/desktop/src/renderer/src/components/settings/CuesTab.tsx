import { Check, ChevronDown, Ellipsis, Info, Plus } from 'lucide-react'
import type React from 'react'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  addImportedFlow,
  cueFlowWebLink,
  packCueFlow,
  type SharedFlow,
} from '../../../../shared/cueFlowPackage'
import {
  activeCueFlow,
  type CueFlow,
  type CueRule,
  DEFAULT_CUE_FLOW_ID,
  isBundledFlow,
  MANUAL_CUE_FLOW,
  restoreDefaultFlow,
} from '../../../../shared/cueFlows'
import { CUE_GRID_TOLERANCE, normalizeCueGridTolerance } from '../../../../shared/cueGrid'
import { CUE_JUMP_BARS } from '../../../../shared/cueJump'
import { CUE_QUANTIZE, type CueQuantize } from '../../../../shared/cueQuantize'
import { DJ_PROGRAMS, type DjProgram } from '../../../../shared/djProgram'
import type { TrackCues } from '../../../../shared/types'
import { useFailureHere } from '../../hooks/useFailureHere'
import { useProgramsAvailable } from '../../hooks/useProgramsAvailable'
import { flowFromTrack } from '../../lib/cueExample'
import { flowName } from '../../lib/cueFlowName'
import { CUE_PROGRAMS } from '../../lib/cuePrograms'
import { FLOW_TO } from '../../lib/cueTwins'
import { MENU_SURFACE } from '../../lib/floatSurface'
import { FLOW_REFUSED, importFlow } from '../../lib/flowImport'
import { mainErrorMessage } from '../../lib/ipcError'
import { ignoreDisabledClick } from '../../lib/menuStep'
import { offeredHere } from '../../lib/platform'
import { LIBRARY_NAME } from '../../lib/reviewLibraries'
import type { SyncedDraft } from '../../lib/settingsDraft'
import type { PatchSynced } from '../../lib/settingsTabs'
import { CueFlowTrackPreview } from '../CueFlowPreview'
import { CueRuleRow } from '../CueRuleRow'
import { FailureNote } from '../FailureNote'
import { SegmentedControl } from '../SegmentedControl'
import { SPLIT_ITEM, useSplitMenu } from '../SplitButton'
import { Tooltip } from '../Tooltip'
import { CheckboxRow } from './CheckboxRow'
import { CueProfileCard, sameRules, useCueProfileRead } from './CueProfileCard'
import { SETTINGS_ICON_ACTION } from './SettingsPrimitives'

interface Props {
  synced: SyncedDraft
  patch: PatchSynced
  rekordboxCollection: string
  cueTrack?: { contentId: string; label: string }
  cueProgram?: DjProgram
  incoming?: SharedFlow[]
}

const NEW_RULE: CueRule = {
  from: 'drop',
  direction: 'back',
  bars: 16,
  repeat: 1,
  when: 'fits',
  place: 'both',
  color: { fixed: 1 },
}

const HEADING = 'text-section font-semibold text-fg-muted'
const DROP_MENU = `${MENU_SURFACE} animate-pop-flat absolute top-full z-50 mt-1 origin-top-right overflow-hidden`
const UNAVAILABLE: Record<DjProgram, string> = {
  rekordbox: 'settings.sourceRekordboxUnavailable',
  traktor: 'settings.sourceTraktorUnavailable',
  engine: 'settings.sourceEngineUnavailable',
  serato: 'settings.sourceSeratoUnavailable',
  virtualdj: 'settings.sourceVirtualdjUnavailable',
}
const CAVEAT: Partial<Record<DjProgram, string>> = {
  traktor: 'settings.cueFlows.targets.caveat.traktor',
  serato: 'settings.cueFlows.targets.caveat.serato',
  virtualdj: 'settings.cueFlows.targets.caveat.virtualdj',
}
const QUANTIZE_LABEL: Record<CueQuantize, string> = {
  bar: 'editor.cues.quantizeBar',
  beat: 'editor.cues.quantizeBeat',
}
const GROUP = 'divide-y divide-[var(--color-line)]'
const AFTER_LINE = 'mt-1 border-t border-[var(--color-line)]'
const LINK_COPIED_MS = 1500

export function CuesTab({
  synced,
  patch,
  rekordboxCollection,
  cueTrack,
  cueProgram,
  incoming,
}: Props): React.JSX.Element {
  const { t: tr } = useTranslation()
  const [current, setCurrent] = useState(synced.activeCueFlow)
  const [removals, setRemovals] = useState(0)
  const [dragged, setDragged] = useState<number | null>(null)
  const [moved, setMoved] = useState<number | null>(null)
  const rulesRef = useRef<HTMLElement>(null)
  const [typed, setTyped] = useState<string | null>(null)
  const [renaming, setRenaming] = useState(false)
  const picker = useSplitMenu()
  const more = useSplitMenu()
  const add = useSplitMenu()
  const [read, onLearned] = useCueProfileRead()
  const [previewed, setPreviewed] = useState<{
    label: string
    cues: TrackCues
    marks?: number[]
  } | null>(null)
  const nameRef = useRef<HTMLInputElement>(null)
  const [linkCopied, setLinkCopied] = useState(0)
  const { failure, say, clear } = useFailureHere()
  const [exportError, setExportError] = useState('')
  const linkCopiedTimer = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => clearTimeout(linkCopiedTimer.current), [])
  useEffect(() => {
    if (moved === null) return
    rulesRef.current?.querySelector<HTMLElement>(`[data-testid="cue-rule-${moved}-move"]`)?.focus()
    setMoved(null)
  }, [moved])
  useEffect(() => {
    if (!renaming) return
    nameRef.current?.focus()
    nameRef.current?.select()
  }, [renaming])
  // The rules serve every library, but CALLs only exist in rekordbox and Traktor paints a
  // cue by its type: where Engine DJ or Traktor is installed, the tab says what reaches them.
  const available = useProgramsAvailable({ refetchOnMount: 'always' })
  const foundBy = Object.fromEntries(DJ_PROGRAMS.map((p) => [p, available[p] ?? false])) as Record<
    DjProgram,
    boolean
  >
  foundBy.rekordbox = rekordboxCollection !== ''
  const missingBy = Object.fromEntries(
    DJ_PROGRAMS.map((p) => [p, available[p] === false]),
  ) as Record<DjProgram, boolean>
  missingBy.rekordbox = !foundBy.rekordbox
  const probing = DJ_PROGRAMS.some((p) => p !== 'rekordbox' && available[p] === undefined)
  const previewPrograms = probing
    ? []
    : DJ_PROGRAMS.filter(
        (p) =>
          offeredHere(p) &&
          foundBy[p] &&
          CUE_PROGRAMS[p].takesFlows &&
          !synced.hiddenSources.includes(p),
      )
  const flows = synced.cueFlows
  const flow = flows.find((f) => f.id === current) ?? activeCueFlow(synced)
  const put = (next: CueFlow) =>
    patch(
      'cueFlows',
      flows.map((f) => (f.id === next.id ? next : f)),
    )
  const rows = flow.rules.map((rule, position) => ({ rule, position }))
  const setRules = (rules: CueRule[]) => put({ ...flow, rules })
  const moveRule = (from: number, to: number) => {
    if (to < 0 || to >= flow.rules.length || to === from) return
    const rules = [...flow.rules]
    const [moved] = rules.splice(from, 1)
    rules.splice(to, 0, moved)
    setRules(rules)
    setRemovals(removals + 1)
    if (dragged === null) setMoved(to)
  }

  const create = () => {
    const made: CueFlow = {
      id: crypto.randomUUID(),
      name: tr('settings.cueFlows.newFlowName', { n: flows.length + 1 }),
      markPoint: true,
      rules: [NEW_RULE],
    }
    patch('cueFlows', [...flows, made])
    select(made.id)
    rename(made.name)
  }

  const learnedFlow = read?.profile?.flow ?? null
  const offered = learnedFlow && !flows.some((f) => sameRules(f, learnedFlow)) ? learnedFlow : null
  const trackFlow = previewed ? flowFromTrack(previewed.cues, previewed.marks) : null
  const fromTrack =
    previewed && trackFlow && !flows.some((f) => sameRules(f, trackFlow))
      ? { flow: trackFlow, track: previewed.label }
      : null
  const adopt = (learned: CueFlow, name: string): string => {
    const made: CueFlow = {
      ...learned,
      id: crypto.randomUUID(),
      name,
    }
    patch('cueFlows', [...flows, made])
    select(made.id)
    return made.id
  }

  const rename = (name: string) => {
    setTyped(name)
    setRenaming(true)
  }

  const endRename = () => {
    setTyped(null)
    setRenaming(false)
  }

  const select = (id: string) => {
    setCurrent(id)
    clear()
    setExportError('')
    endRename()
  }

  const remove = () => {
    patch(
      'cueFlows',
      flows.filter((f) => f.id !== flow.id),
    )
    if (synced.activeCueFlow === flow.id) patch('activeCueFlow', DEFAULT_CUE_FLOW_ID)
    setCurrent(DEFAULT_CUE_FLOW_ID)
    setExportError('')
  }

  // Once per arrival: joined to the flows of the render it came in, so a later edit of the
  // list never brings it back. Flows that arrived together are added in the order they came,
  // and the last one is shown.
  // biome-ignore lint/correctness/useExhaustiveDependencies: keyed on the arrival alone, not on every edit of the list.
  useEffect(() => {
    if (!incoming || incoming.length === 0) return
    let next = { flows, id: '' }
    for (const flow of incoming)
      next = addImportedFlow(next.flows, flow, crypto.randomUUID(), (f) => flowName(f, tr))
    if (next.flows !== flows) patch('cueFlows', next.flows)
    select(next.id)
  }, [incoming])

  // Each copy counts up, so a second one while the first confirmation still shows raises it
  // again instead of leaving the DJ unsure the link was taken.
  const copyLink = () => {
    void window.api.copyText(cueFlowWebLink(packCueFlow(flow, flowName(flow, tr)))).then(() => {
      setLinkCopied((n) => n + 1)
      clearTimeout(linkCopiedTimer.current)
      linkCopiedTimer.current = setTimeout(() => setLinkCopied(0), LINK_COPIED_MS)
    })
  }

  // Said beside the flow, as Settings does for its own backup: without it a failed write
  // closes the dialog on nothing.
  const exportFlow = async () => {
    setExportError('')
    const name = flowName(flow, tr)
    try {
      await window.api.exportCueFlow(packCueFlow(flow, name), name)
    } catch (e) {
      setExportError(
        tr('settings.cueFlows.exportFailed', { reason: mainErrorMessage(e, tr, String(e)) }),
      )
    }
  }

  const inUse = synced.activeCueFlow === MANUAL_CUE_FLOW ? null : activeCueFlow(synced).id
  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col gap-2" data-search-id="cueFlows.flows">
        <div className="flex items-center justify-between gap-3">
          <h3 className={`${HEADING} shrink-0`}>{tr('settings.cueFlows.flows')}</h3>
          <div className="flex min-w-0 text-label">
            {failure && <FailureNote text={failure} testid="cue-flow-import-failed" />}
          </div>
        </div>
        <div className="flex items-center gap-2">
          {renaming ? (
            <input
              data-testid="cue-flow-name"
              aria-label={tr('settings.cueFlows.name')}
              ref={nameRef}
              value={typed ?? flowName(flow, tr)}
              placeholder={flowName(flow, tr)}
              onBlur={endRename}
              onKeyDown={(e) => {
                if (e.key !== 'Enter' && e.key !== 'Escape') return
                e.preventDefault()
                e.stopPropagation()
                endRename()
              }}
              onChange={(e) => {
                setTyped(e.target.value)
                put({ ...flow, name: e.target.value })
              }}
              className="h-8 min-w-0 flex-1 rounded-md border border-[var(--color-accent)] bg-[var(--color-field)] px-3 text-sm text-fg outline-none"
            />
          ) : (
            <div ref={picker.ref} className="relative min-w-0 flex-1">
              <button
                type="button"
                data-testid="cue-flow-picker"
                ref={picker.toggleRef}
                aria-haspopup="menu"
                aria-expanded={picker.open}
                onClick={() => picker.setOpen((v) => !v)}
                className="press flex h-8 w-full min-w-0 items-center gap-2 rounded-md border border-[var(--color-input-border)] bg-[var(--color-field)] pr-2.5 pl-3 text-left text-sm text-fg"
              >
                <span className="min-w-0 flex-1 truncate">{flowName(flow, tr)}</span>
                {inUse === flow.id && (
                  <span className="shrink-0 text-xs text-fg-dim">
                    {tr('settings.cueFlows.inUse')}
                  </span>
                )}
                <ChevronDown className="h-3.5 w-3.5 shrink-0 text-fg-dim" aria-hidden="true" />
              </button>
              {picker.open && (
                <div
                  ref={picker.menuRef}
                  data-bare={picker.keyed}
                  role="menu"
                  aria-label={tr('settings.cueFlows.flows')}
                  onKeyDown={picker.onMenuKeyDown}
                  className={`${DROP_MENU} right-0 left-0`}
                >
                  {flows.map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      role="menuitemradio"
                      aria-checked={f.id === flow.id}
                      data-testid={`cue-flow-${f.id}`}
                      onClick={() => {
                        picker.setOpen(false)
                        select(f.id)
                      }}
                      className={`${SPLIT_ITEM} justify-start gap-2`}
                    >
                      <Check
                        className={`h-3.5 w-3.5 shrink-0 ${f.id === flow.id ? '' : 'invisible'}`}
                        aria-hidden="true"
                      />
                      <span className="min-w-0 flex-1 truncate">{flowName(f, tr)}</span>
                      {inUse === f.id && (
                        <span
                          data-testid="cue-flow-in-use"
                          className="shrink-0 text-xs text-fg-dim"
                        >
                          {tr('settings.cueFlows.inUse')}
                        </span>
                      )}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
          <div ref={add.ref} className="relative">
            <button
              type="button"
              data-testid="cue-flow-add"
              ref={add.toggleRef}
              aria-label={tr('settings.cueFlows.addFlow')}
              aria-haspopup="menu"
              aria-expanded={add.open}
              onClick={() => add.setOpen((v) => !v)}
              className={`${SETTINGS_ICON_ACTION} aria-expanded:text-[var(--color-accent)]`}
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              {!add.open && <Tooltip label={tr('settings.cueFlows.addFlow')} />}
            </button>
            {add.open && (
              <div
                ref={add.menuRef}
                data-bare={add.keyed}
                role="menu"
                aria-label={tr('settings.cueFlows.addFlow')}
                onKeyDown={add.onMenuKeyDown}
                className={`${DROP_MENU} right-0 w-60`}
              >
                <button
                  type="button"
                  role="menuitem"
                  data-testid="cue-flow-add-new"
                  onClick={() => {
                    add.setOpen(false)
                    create()
                  }}
                  className={SPLIT_ITEM}
                >
                  {tr('settings.cueFlows.newFlow')}
                </button>
                {offered && (
                  <button
                    type="button"
                    role="menuitem"
                    data-testid="cue-flow-add-learned"
                    onClick={() => {
                      add.setOpen(false)
                      patch('activeCueFlow', adopt(offered, tr('settings.cueFlows.learnedName')))
                    }}
                    className={SPLIT_ITEM}
                  >
                    {tr('settings.cueFlows.newFromLearned')}
                  </button>
                )}
                {fromTrack && (
                  <button
                    type="button"
                    role="menuitem"
                    data-testid="cue-flow-add-track"
                    onClick={() => {
                      add.setOpen(false)
                      adopt(
                        fromTrack.flow,
                        tr('settings.cueFlows.fromTrackName', { track: fromTrack.track }),
                      )
                    }}
                    className={SPLIT_ITEM}
                  >
                    <span className="min-w-0 truncate">
                      {tr('settings.cueFlows.newFromTrack', { track: fromTrack.track })}
                    </span>
                  </button>
                )}
                <button
                  type="button"
                  role="menuitem"
                  data-testid="cue-flow-import"
                  onClick={() => {
                    add.setOpen(false)
                    clear()
                    void importFlow((reason) => {
                      const why = tr(FLOW_REFUSED[reason])
                      say(`${tr('settings.cueFlows.notOpened')} · ${why}`, { short: why })
                    })
                  }}
                  className={`${SPLIT_ITEM} ${AFTER_LINE}`}
                >
                  {tr('settings.cueFlows.importFile')}
                </button>
              </div>
            )}
          </div>
          <div ref={more.ref} className="relative">
            <button
              type="button"
              data-testid="cue-flow-more"
              ref={more.toggleRef}
              aria-label={tr('settings.cueFlows.moreActions')}
              aria-haspopup="menu"
              aria-expanded={more.open}
              onClick={() => more.setOpen((v) => !v)}
              className={`${SETTINGS_ICON_ACTION} aria-expanded:text-[var(--color-accent)]`}
            >
              <Ellipsis className="h-3.5 w-3.5" aria-hidden="true" />
              <Tooltip
                key={linkCopied}
                label={linkCopied ? tr('settings.cueFlows.linkCopied') : ''}
                shown={linkCopied > 0}
              />
            </button>
            {more.open && (
              <div
                ref={more.menuRef}
                data-bare={more.keyed}
                role="menu"
                aria-label={tr('settings.cueFlows.moreActions')}
                onKeyDown={more.onMenuKeyDown}
                onClickCapture={ignoreDisabledClick}
                className={`${DROP_MENU} right-0 w-60`}
              >
                <button
                  type="button"
                  role="menuitem"
                  data-testid="cue-flow-use"
                  aria-disabled={inUse === flow.id || undefined}
                  onClick={() => {
                    more.setOpen(false)
                    patch('activeCueFlow', flow.id)
                  }}
                  className={`${SPLIT_ITEM} aria-disabled:cursor-not-allowed aria-disabled:opacity-40`}
                >
                  {tr('settings.cueFlows.use')}
                </button>
                <button
                  type="button"
                  role="menuitem"
                  data-testid="cue-flow-rename"
                  onClick={() => {
                    more.setOpen(false)
                    rename(flowName(flow, tr))
                  }}
                  className={SPLIT_ITEM}
                >
                  {tr('settings.cueFlows.rename')}
                </button>
                <button
                  type="button"
                  role="menuitem"
                  data-testid="cue-flow-copy-link"
                  onClick={() => {
                    more.setOpen(false)
                    copyLink()
                  }}
                  className={`${SPLIT_ITEM} ${AFTER_LINE}`}
                >
                  {tr('settings.cueFlows.copyLink')}
                </button>
                <button
                  type="button"
                  role="menuitem"
                  data-testid="cue-flow-export"
                  onClick={() => {
                    more.setOpen(false)
                    void exportFlow()
                  }}
                  className={SPLIT_ITEM}
                >
                  {tr('settings.cueFlows.exportFile')}
                </button>
                {isBundledFlow(flow.id) ? (
                  <button
                    type="button"
                    role="menuitem"
                    data-testid="cue-flow-restore"
                    onClick={() => {
                      more.setOpen(false)
                      patch('cueFlows', restoreDefaultFlow(flows, flow.id))
                    }}
                    className={`${SPLIT_ITEM} ${AFTER_LINE}`}
                  >
                    {tr('settings.cueFlows.restore')}
                  </button>
                ) : (
                  <button
                    type="button"
                    role="menuitem"
                    data-testid="cue-flow-delete"
                    onClick={() => {
                      more.setOpen(false)
                      remove()
                    }}
                    className={`${SPLIT_ITEM} ${AFTER_LINE} text-danger`}
                  >
                    {tr('settings.cueFlows.delete')}
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
        {exportError && (
          <p role="alert" data-testid="cue-flow-export-error" className="text-sm text-danger">
            {exportError}
          </p>
        )}
      </div>

      <div data-testid="cue-flow-bench">
        <div
          data-testid="cue-flow-bench-pin"
          className="sticky top-0 z-10 border-b border-[var(--color-line)] bg-[var(--color-panel)]"
        >
          <section
            data-testid="cue-flow-bench-preview"
            aria-label={tr('settings.cueFlows.preview')}
            className="pb-1"
          >
            <CueFlowTrackPreview
              flow={flow}
              track={cueTrack}
              programs={previewPrograms}
              inWindow={cueProgram}
              taste={read?.profile?.taste}
              onShown={setPreviewed}
            />
          </section>
        </div>
        <section
          ref={rulesRef}
          aria-label={tr('settings.cueFlows.rules')}
          className="divide-y divide-[var(--color-line)]"
        >
          {rows.map(({ rule, position }) => (
            <CueRuleRow
              key={`${flow.id}-${removals}-${position}`}
              rule={rule}
              index={position}
              onChange={(next) => setRules(flow.rules.map((r, j) => (j === position ? next : r)))}
              onRemove={() => {
                setRules(flow.rules.filter((_, j) => j !== position))
                setRemovals(removals + 1)
              }}
              reorder={
                flow.rules.length > 1 ? { dragged, onArm: setDragged, onMove: moveRule } : undefined
              }
            />
          ))}
          {flow.rules.length === 0 && (
            <p data-testid="cue-flow-no-rules" className="py-3 text-xs text-fg-dim">
              {tr('settings.cueFlows.noRules')}
            </p>
          )}
          <div className="py-2.5 text-sm">
            <CheckboxRow
              testid="cue-flow-mark-point"
              checked={flow.markPoint}
              onChange={(markPoint) => put({ ...flow, markPoint })}
              label={tr('settings.cueFlows.markPoint')}
            />
          </div>
          <div className="py-2.5">
            <button
              type="button"
              data-testid="cue-rule-add"
              onClick={() => setRules([...flow.rules, NEW_RULE])}
              className="press text-xs text-[var(--color-accent)] hover:text-[var(--color-accent-hover)]"
            >
              {`+ ${tr('settings.cueFlows.addRule')}`}
            </button>
          </div>
        </section>
      </div>

      <div className="flex flex-col gap-2">
        <h3 className={`${HEADING} flex items-center gap-1.5`}>
          {tr('settings.cueFlows.targets.title')}
          <span
            data-testid="cue-flow-targets-help"
            role="note"
            className="relative flex h-5 w-5 items-center justify-center text-fg-dim hover:text-fg-muted"
          >
            <Info className="h-3 w-3" aria-hidden="true" />
            <span className="sr-only">{tr('settings.cueFlows.targets.hint')}</span>
            <Tooltip label={tr('settings.cueFlows.targets.hint')} />
          </span>
        </h3>
        <div data-testid="cue-flow-targets" className={`${GROUP} text-sm`}>
          {DJ_PROGRAMS.filter(offeredHere).map((library) => {
            const name = LIBRARY_NAME[library]
            const key = FLOW_TO[library]
            const found = foundBy[library]
            const reached = found && CUE_PROGRAMS[library].takesFlows
            const caveat = missingBy[library] ? undefined : CAVEAT[library]
            return (
              <div
                key={library}
                data-testid={`cue-flow-target-${library}`}
                className="flex items-center gap-3 py-2.5"
              >
                <div className="flex shrink-0 items-center gap-1.5">
                  <CheckboxRow
                    testid={`settings-cue-flow-to-${library}`}
                    checked={reached && synced[key]}
                    onChange={(v) => patch(key, v)}
                    label={name}
                    disabled={!reached}
                  />
                  {caveat && (
                    <button
                      type="button"
                      data-testid={`settings-cue-flow-to-${library}-caveat`}
                      className="press relative inline-flex rounded text-fg-faint hover:text-fg focus-visible:text-fg"
                    >
                      <Info className="h-3.5 w-3.5" aria-hidden="true" />
                      <span className="sr-only">{tr(caveat)}</span>
                      <Tooltip label={tr(caveat)} />
                    </button>
                  )}
                </div>
                <span
                  data-testid={`settings-cue-flow-to-${library}-${missingBy[library] ? 'missing' : 'gets'}`}
                  className="min-w-0 flex-1 truncate text-right text-xs text-fg-dim"
                >
                  {missingBy[library]
                    ? tr(UNAVAILABLE[library])
                    : tr(`settings.cueFlows.targets.gets.${library}`)}
                </span>
              </div>
            )
          })}
        </div>
      </div>
      <div className="flex flex-col gap-2">
        <h3 className={HEADING}>{tr('settings.cueFlows.manual.title')}</h3>
        <div data-testid="cue-manual" className={`${GROUP} text-sm`}>
          <div
            data-search-id="cueFlows.manual.jump"
            className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 py-2.5"
          >
            <div className="min-w-0">
              <p className="text-fg">{tr('settings.cueFlows.manual.jump')}</p>
              <p className="text-xs text-fg-dim">{tr('settings.cueFlows.manual.unit')}</p>
            </div>
            <SegmentedControl
              compact
              options={CUE_JUMP_BARS.map(String)}
              value={String(synced.cueJumpBars)}
              onChange={(bars) =>
                patch(
                  'cueJumpBars',
                  CUE_JUMP_BARS.find((b) => String(b) === bars) ?? synced.cueJumpBars,
                )
              }
              testidPrefix="cue-jump"
              labelFor={(bars) => bars}
              label={tr('settings.cueFlows.manual.jump')}
            />
          </div>
          <div
            data-search-id="cueFlows.manual.quantize"
            className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 py-2.5"
          >
            <p className="min-w-0 text-fg">{tr('settings.cueFlows.manual.quantize')}</p>
            <SegmentedControl
              compact
              options={CUE_QUANTIZE}
              value={synced.cueQuantize}
              onChange={(unit) => patch('cueQuantize', unit)}
              testidPrefix="cue-quantize"
              labelFor={(unit) => tr(QUANTIZE_LABEL[unit])}
              label={tr('settings.cueFlows.manual.quantize')}
            />
          </div>
          <div
            data-search-id="cueFlows.manual.gridTolerance"
            className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 py-2.5"
          >
            <div className="min-w-0">
              <p className="text-fg">{tr('settings.cueFlows.manual.gridTolerance')}</p>
              <p className="text-xs text-fg-dim">
                {tr('settings.cueFlows.manual.gridToleranceUnit')}
              </p>
            </div>
            <SegmentedControl
              compact
              options={CUE_GRID_TOLERANCE.map(String)}
              value={String(synced.cueGridTolerance)}
              onChange={(ms) => patch('cueGridTolerance', normalizeCueGridTolerance(Number(ms)))}
              testidPrefix="cue-grid-tolerance"
              labelFor={(ms) => `${ms} ms`}
              label={tr('settings.cueFlows.manual.gridTolerance')}
            />
          </div>
          <div data-search-id="cueFlows.autoMarkOnOpen" className="flex items-center py-2.5">
            <CheckboxRow
              testid="settings-cue-auto-mark-on-open"
              checked={synced.cueAutoMarkOnOpen}
              onChange={(v) => patch('cueAutoMarkOnOpen', v)}
              label={tr('settings.cueFlows.autoMarkOnOpen')}
            />
          </div>
          <div data-search-id="cueFlows.autoMarkNew" className="flex items-center gap-1.5 py-2.5">
            <CheckboxRow
              testid="settings-cue-auto-mark-new"
              checked={synced.cueAutoMarkNew}
              onChange={(v) => patch('cueAutoMarkNew', v)}
              label={tr('settings.cueFlows.autoMarkNew')}
              disabled={synced.activeCueFlow === MANUAL_CUE_FLOW}
            />
            <button
              type="button"
              data-testid="settings-cue-auto-mark-new-hint"
              className="press relative inline-flex rounded text-fg-faint hover:text-fg focus-visible:text-fg"
            >
              <Info className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="sr-only">{tr('settings.cueFlows.autoMarkNewHint')}</span>
              <Tooltip label={tr('settings.cueFlows.autoMarkNewHint')} />
            </button>
          </div>
          <div data-search-id="cueFlows.toReviewShown" className="flex items-center gap-1.5 py-2.5">
            <CheckboxRow
              testid="settings-to-review-shown"
              checked={synced.toReviewShown}
              onChange={(v) => patch('toReviewShown', v)}
              label={tr('settings.cueFlows.toReviewShown')}
            />
            <button
              type="button"
              data-testid="settings-to-review-shown-hint"
              className="press relative inline-flex rounded text-fg-faint hover:text-fg focus-visible:text-fg"
            >
              <Info className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="sr-only">{tr('settings.cueFlows.toReviewShownHint')}</span>
              <Tooltip label={tr('settings.cueFlows.toReviewShownHint')} />
            </button>
          </div>
          <div
            data-testid="cue-letters"
            data-search-id="cueFlows.lettersByTime"
            className="flex items-center gap-1.5 py-2.5"
          >
            <CheckboxRow
              testid="settings-cue-letters-by-time"
              checked={synced.cueLettersByTime}
              onChange={(v) => patch('cueLettersByTime', v)}
              label={tr('settings.cueFlows.lettersByTime')}
            />
            <button
              type="button"
              data-testid="settings-cue-letters-hint"
              className="press relative inline-flex rounded text-fg-faint hover:text-fg focus-visible:text-fg"
            >
              <Info className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="sr-only">{tr('settings.cueFlows.lettersByTimeHint')}</span>
              <Tooltip label={tr('settings.cueFlows.lettersByTimeHint')} />
            </button>
          </div>
        </div>
      </div>
      <div className="flex flex-col gap-2">
        <h3 className={HEADING}>{tr('settings.cueFlows.phrases.title')}</h3>
        <div data-testid="cue-phrases" className={`${GROUP} text-sm`}>
          <div data-search-id="cueFlows.phrases.show" className="flex items-center py-2.5">
            <CheckboxRow
              testid="settings-cue-phrases-shown"
              checked={synced.cuePhrasesShown}
              onChange={(v) => patch('cuePhrasesShown', v)}
              label={tr('settings.cueFlows.phrases.show')}
            />
          </div>
          <div
            data-testid="cue-phrases-auto"
            data-search-id="cueFlows.phrases.auto"
            className="flex items-center gap-1.5 py-2.5"
          >
            <CheckboxRow
              testid="settings-cue-phrases-auto"
              checked={synced.cuePhrasesShown && synced.cuePhrasesAuto}
              onChange={(v) => patch('cuePhrasesAuto', v)}
              label={tr('settings.cueFlows.phrases.auto')}
              disabled={!synced.cuePhrasesShown}
            />
            <button
              type="button"
              data-testid="settings-cue-phrases-auto-hint"
              className="press relative inline-flex rounded text-fg-faint hover:text-fg focus-visible:text-fg"
            >
              <Info className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="sr-only">{tr('settings.cueFlows.phrases.autoHint')}</span>
              <Tooltip label={tr('settings.cueFlows.phrases.autoHint')} />
            </button>
          </div>
        </div>
      </div>
      {read && <CueProfileCard read={read} onLearned={onLearned} synced={synced} patch={patch} />}
    </div>
  )
}
