import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Check, ChevronDown, Sparkle } from 'lucide-react'
import type React from 'react'
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { activeCueFlow, MANUAL_CUE_FLOW } from '../../../shared/cueFlows'
import { CUE_SLOTS, strictestSlots } from '../../../shared/cueSlots'
import { type DjProgram, programOf, programsInOrder } from '../../../shared/djProgram'
import type { GridCheck } from '../../../shared/gridAudit'
import type { CommentMode } from '../../../shared/phraseCount'
import type { CueLibrary, Settings, TrackCues } from '../../../shared/types'
import { trackCuesQuery } from '../hooks/useTrackCues'
import {
  joinMarksDone,
  keepMarksDone,
  type MarksBackOutcome,
  type MarksDone,
  saveAcceptedMarks,
  undoAcceptedMarks,
  useMarksDone,
} from '../lib/acceptedMarks'
import type { LocalActivityReport } from '../lib/activityLog'
import { askToApply } from '../lib/appliesLater'
import { askTraktorCanSave } from '../lib/askTraktorCanSave'
import { PRIMARY_BUTTON_SMALL } from '../lib/buttons'
import {
  type AutoMarkTarget,
  acceptAutoMarks,
  type ClearedCues,
  clearCueDrafts,
  useAutoMarkRun,
} from '../lib/cueAutoMark'
import { cueProgramOf, programsOfSave } from '../lib/cuePrograms'
import {
  cueSessionGeneration,
  forgetDrafts,
  keepAutoMark,
  keepAutoMarkAnswered,
  keptDrafts,
  useAutoMarks,
  useUnsavedCueTracks,
} from '../lib/cueSession'
import { planTwins, twinSettingsOf } from '../lib/cueTwins'
import { MENU_SURFACE } from '../lib/floatSurface'
import { useGridBatchBusy } from '../lib/gridBatchRun'
import {
  handOverSavedCues,
  type PhrasedComment,
  recountedComments,
  type SavedCues,
} from '../lib/phraseCountBatch'
import { type CueDraftsSaved, readsOtherAudio, saveCueDrafts } from '../lib/saveCueDrafts'
import { useAppSettings } from '../lib/settingsContext'
import type { AutoMarkKind } from '../lib/triage'
import { BatchDoneLine } from './BatchDoneLine'
import { BatchProgress } from './BatchProgress'
import { ACTION, BatchRow, DOT } from './BatchRow'
import { saveAllKey } from './CuesSection'
import { flowOption } from './FlowRow'
import { GridBatchBlock } from './GridBatchBlock'
import { SAVE_FAILED, type SaveFailure } from './QuitConfirm'
import { SECTION_FOOT, SECTION_ROOT, SectionTitle } from './SectionStrip'
import { Select } from './Select'
import { useSplitMenu } from './SplitButton'

const LIBRARIES = programsInOrder(['rekordbox', 'traktor', 'engine', 'serato', 'virtualdj'])
const LIBRARY_NAME: Record<CueLibrary, string> = {
  rekordbox: 'rekordbox',
  traktor: 'Traktor',
  engine: 'Engine DJ',
  serato: 'Serato',
  virtualdj: 'VirtualDJ',
}

const HOLLOW_DOT = 'border border-[var(--color-fg-faint)]'
const WORD =
  'press inline-flex items-center gap-1 text-xs text-[var(--color-accent)] hover:text-[var(--color-accent-hover)] disabled:opacity-40'
const PRIMARY_BODY =
  'press -mr-px inline-flex items-center gap-2 rounded-l-lg bg-[var(--color-accent)] px-3 py-1.5 text-xs font-medium text-[var(--color-on-accent)] hover:bg-[var(--color-accent-hover)] disabled:opacity-40'
const PRIMARY_TOGGLE =
  'press relative inline-flex items-center rounded-r-lg bg-[var(--color-accent)] px-1.5 text-[var(--color-on-accent)] before:absolute before:inset-y-1.5 before:left-0 before:w-px before:bg-[var(--color-on-accent)]/20 hover:bg-[var(--color-accent-hover)] disabled:opacity-40'
const OPTIONS_MENU = `${MENU_SURFACE} animate-pop-flat absolute bottom-full left-0 z-50 mb-2 min-w-48 origin-bottom-left overflow-hidden`
const OPTIONS_ITEM =
  'flex w-full items-center gap-2 whitespace-nowrap rounded px-3 py-1.5 text-left text-xs hover:bg-[var(--color-hover)] aria-disabled:hover:bg-transparent focus-visible:bg-[var(--color-hover)] focus-visible:shadow-none'

// The cues slot with several tracks selected: pick the flow, Auto marcar them all and accept
// every proposal at once, without opening each track. Accepting saves straight away, with
// Deshacer beside the result, so there is no second step to save the same answer.
export function CuesBatchSection({
  targets,
  onMark,
  onFlow,
  gridCheckOf,
  onShowBadGrid,
  onShowMarked,
  onShowGridReview,
  gridReviewComing,
  onOpenGridTrack,
  inReview,
  onPhrases,
  onRestoreComments,
  onRecomposeComments,
  onCommentsSaved,
  onSaveSettings,
  onSaved,
  onBatchDone,
}: {
  targets: AutoMarkTarget[]
  onMark: (contentIds: string[]) => void
  onFlow: (id: string) => void
  gridCheckOf: (contentId: string) => GridCheck | null | undefined
  onShowBadGrid: () => void
  onShowMarked: (kind: AutoMarkKind) => void
  onShowGridReview?: () => void
  gridReviewComing?: boolean
  onOpenGridTrack?: (contentId: string) => void
  inReview: boolean
  onPhrases: (
    mode: CommentMode,
  ) => Promise<{ done: number; skipped: number; comments: PhrasedComment[] }>
  onRestoreComments: (comments: PhrasedComment[]) => void
  onRecomposeComments: (comments: PhrasedComment[], mode: CommentMode) => PhrasedComment[]
  onCommentsSaved: (comments: PhrasedComment[], toFile: boolean) => void
  onSaveSettings: (patch: Partial<Settings>) => void
  onSaved?: (saved: SavedCues[]) => void
  onBatchDone?: (report: LocalActivityReport) => void
}): React.JSX.Element {
  const { t: tr, i18n } = useTranslation()
  const queryClient = useQueryClient()
  const settings = useAppSettings()
  const marks = useAutoMarks()
  const run = useAutoMarkRun()
  const unsavedAll = useUnsavedCueTracks()
  // A grid run saves the tracks it adjusted at its end, and the block's own actions save or
  // undo them: saved from here meanwhile, a track would go to the program twice, and cues
  // marked, accepted, put aside, phrased or cleared here would change the very tracks the run
  // is adjusting.
  const gridBusy = useGridBatchBusy()
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null)
  const [saveFailed, setSaveFailed] = useState<{ program: SaveFailure; forIds: string } | null>(
    null,
  )
  const [undoNote, setUndoNote] = useState<{
    skipped: number
    unknown: number
    failed: boolean
    locked: boolean
    forIds: string
  } | null>(null)
  const [phrasing, setPhrasing] = useState(false)
  const [cleared, setCleared] = useState<{ result: ClearedCues; forIds: string } | null>(null)
  const [phrased, setPhrased] = useState<{ done: number; skipped: number } | null>(null)
  const [unsavedComments, setUnsavedComments] = useState<PhrasedComment[]>([])
  // A cue save hands its counts over after its grid reads, by when a Put phrases pressed
  // before the save may have changed the list.
  const unsavedNow = useRef(unsavedComments)
  unsavedNow.current = unsavedComments
  const [commentsFailed, setCommentsFailed] = useState<'rekordbox' | number | null>(null)
  const commentsMenu = useSplitMenu()
  const acceptMenu = useSplitMenu()
  const savingNow = useRef(false)
  const progressId = useId()
  useEffect(
    () =>
      window.api.cues.onCommentProgress((p) => {
        if (savingNow.current) setProgress(p)
      }),
    [],
  )
  const mode: CommentMode = settings.commentsReplace ? 'replace' : 'prepend'
  // The mode the DJ has picked by the time a cue save hands its counts over.
  const modeNow = useRef(mode)
  modeNow.current = mode
  const putPhrases = async () => {
    setPhrasing(true)
    try {
      const { comments, ...result } = await onPhrases(mode)
      setPhrased(result)
      setUnsavedComments((kept) => {
        const byId = new Map(kept.map((c) => [c.id, c]))
        for (const c of comments.filter((c) => programOf(c.contentId) === 'rekordbox'))
          byId.set(c.id, { ...c, before: byId.get(c.id)?.before ?? c.before })
        return [...byId.values()]
      })
      setCommentsFailed(null)
    } finally {
      setPhrasing(false)
    }
  }
  const saveComments = async () => {
    savingNow.current = true
    setBusy(true)
    try {
      const toFile = settings.commentsToFile
      const result = await askToApply(['rekordbox'])
        .then(() => {
          if (toFile) setProgress({ done: 0, total: unsavedComments.length })
          return window.api.cues.saveComments(
            unsavedComments.map(({ contentId, path, label, count }) => ({
              contentId,
              path,
              label,
              count,
              mode,
            })),
            toFile,
          )
        })
        .then(
          (saved) => saved,
          () => null,
        )
      setCommentsFailed(!result ? 'rekordbox' : result.failed.length || null)
      if (!result) return
      // failed and unwritten name files; skipped names the tracks main told as analysed on
      // another audio, of which nothing was written.
      const pending = new Set([...result.failed, ...result.unwritten])
      const refused = new Set(result.skipped)
      const stays = (c: { path: string; contentId: string }) =>
        pending.has(c.path) || refused.has(c.contentId)
      onCommentsSaved(
        unsavedComments.filter((c) => !stays(c)),
        toFile,
      )
      setUnsavedComments(unsavedComments.filter(stays))
    } finally {
      savingNow.current = false
      setProgress(null)
      setBusy(false)
    }
  }
  const pickToFile = (toFile: boolean) => {
    commentsMenu.setOpen(false)
    onSaveSettings({ commentsToFile: toFile })
  }
  const pickReplace = (replace: boolean) => {
    commentsMenu.setOpen(false)
    onSaveSettings({ commentsReplace: replace })
    setUnsavedComments(onRecomposeComments(unsavedComments, replace ? 'replace' : 'prepend'))
  }
  const commentOption = (id: string, key: string, checked: boolean, pick: () => void) => (
    <button
      type="button"
      data-testid={`cues-batch-comments-${id}`}
      role="menuitemradio"
      aria-checked={checked}
      onClick={pick}
      className={OPTIONS_ITEM}
    >
      <Check
        className={`h-3.5 w-3.5 shrink-0 text-[var(--color-accent)] ${checked ? '' : 'invisible'}`}
        strokeWidth={2.5}
        aria-hidden="true"
      />
      {tr(`editor.cues.batch.${key}`)}
    </button>
  )
  const discardComments = () => {
    onRestoreComments(unsavedComments)
    setUnsavedComments([])
    setCommentsFailed(null)
    setPhrased(null)
  }
  const ids = targets.map((t) => t.contentId)
  const idsKey = [...ids].sort().join('\n')
  const shown = cleared?.forIds === idsKey ? cleared.result : null
  const marksDone = useMarksDone(idsKey)
  const [nonePlaced, setNonePlaced] = useState<string | null>(null)
  // Said about the selection the save ran on, as the line is.
  const failed = saveFailed?.forIds === idsKey ? saveFailed.program : null
  // Said about the selection Deshacer ran on, and gone for good once the DJ moves on from it.
  if (undoNote && undoNote.forIds !== idsKey) setUndoNote(null)
  const clearDiscardable = !!shown && shown.cleared.length > 0
  const gated = ids.some((id) => cueProgramOf(id).collectionGate !== null)
  const { data: canSave = true } = useQuery({
    queryKey: ['traktor-can-save', settings.traktorNmlPath],
    queryFn: askTraktorCanSave,
    enabled: gated,
  })
  const savable = (contentId: string) => canSave || cueProgramOf(contentId).collectionGate === null
  // Written over an analysis of another audio, the cues would land off the file's own music.
  const writable = (contentId: string) =>
    savable(contentId) && !readsOtherAudio(queryClient, contentId)
  const unsaved = new Set(ids.filter((id) => unsavedAll.has(id) && savable(id)))
  const drafts = keptDrafts().filter((d) => unsaved.has(d.contentId))
  const twinSettings = twinSettingsOf(settings)
  const { data: plans = [] } = useQuery({
    queryKey: [
      'cue-twin-plans-batch',
      drafts.map((d) => [
        d.contentId,
        d.path,
        d.label,
        d.draft.cues,
        d.draft.origin,
        d.draft.locked,
        d.draft.marked,
      ]),
      [...unsavedAll].sort(),
      twinSettings,
    ],
    queryFn: planTwins(queryClient, drafts, twinSettings),
    enabled: drafts.length > 0,
  })
  const twins = drafts.length > 0 ? plans.filter((p) => savable(p.contentId)) : []
  const reach = LIBRARIES.map((library) => ({
    library,
    tracks:
      [...unsaved].filter((id) => programOf(id) === library).length +
      twins.filter((p) => p.library === library && p.status === 'planned').length,
    kept: twins.filter((p) => p.library === library && p.status === 'unsaved').length,
  })).filter((r) => r.tracks + r.kept > 0)
  const reachesOthers = twins.length > 0
  const ofKind = (kind: string) => ids.filter((id) => marks.get(id)?.kind === kind).length
  const proposals = ids.reduce((sum, id) => {
    const mark = marks.get(id)
    return sum + (mark?.kind === 'proposed' ? mark.proposals.length : 0)
  }, 0)
  const unmarkedIds = ids.filter((id) => !marks.has(id))
  // The program may have analysed a track since it was told as not analysed. One whose proposals
  // the DJ threw away stays out, or the same ones would come back.
  const markableIds = ids.filter((id) => {
    const kind = marks.get(id)?.kind
    return kind === undefined || kind === 'unanalysed'
  })
  const sureProposals = ids.reduce((sum, id) => {
    const mark = marks.get(id)
    return sum + (mark?.kind === 'proposed' ? mark.proposals.filter((p) => p.sure).length : 0)
  }, 0)
  const proposalsDetail =
    sureProposals > 0 && sureProposals < proposals
      ? tr('editor.cues.marks.detail', {
          cues: tr('editor.cues.marks.cues', { count: proposals }),
          sure: tr('editor.cues.marks.sure', { count: sureProposals }),
        })
      : tr('editor.cues.marks.cues', { count: proposals })
  const unanalysedLabel =
    programOf(targets[0]?.contentId) === 'rekordbox'
      ? tr('editor.cues.auto.unanalysed')
      : tr('trackList.autoMark.unanalysed')
  const marksRows = [
    {
      kind: 'proposed',
      label: tr('editor.cues.batch.withProposals'),
      detail: proposalsDetail,
      count: ofKind('proposed'),
      dot: 'bg-[var(--color-accent)]',
      opens: true,
    },
    {
      kind: 'marked',
      label: tr('editor.cues.marks.marked'),
      count: ofKind('marked'),
      dot: 'bg-good',
      always: true,
    },
    {
      kind: 'none',
      label: tr('editor.cues.marks.none'),
      count: ofKind('none'),
      dot: HOLLOW_DOT,
      opens: true,
    },
    {
      kind: 'unanalysed',
      label: unanalysedLabel,
      count: ofKind('unanalysed'),
      dot: HOLLOW_DOT,
      opens: true,
    },
    {
      kind: 'discarded',
      label: tr('editor.cues.marks.discarded'),
      count: ofKind('discarded'),
      dot: HOLLOW_DOT,
      opens: true,
    },
    {
      kind: 'unmarked',
      label: tr('editor.cues.marks.unmarked'),
      count: unmarkedIds.length,
      dot: HOLLOW_DOT,
    },
  ]
  const manual = settings.activeCueFlow === MANUAL_CUE_FLOW
  // Each track is marked with its own program's slots. The picker draws one plan, so on a
  // selection that mixes programs it draws only what every one of them would get.
  const programs = [...new Set(ids.map(programOf))].sort().join(' ')
  const flowSlots = useMemo(
    () =>
      strictestSlots(
        programs
          .split(' ')
          .filter(Boolean)
          .map((p) => CUE_SLOTS[p as DjProgram]),
      ),
    [programs],
  )
  const flowOptions = useMemo(
    () => [
      ...settings.cueFlows.map((f) => flowOption(f, tr, 'cues-batch-flow', flowSlots)),
      { value: MANUAL_CUE_FLOW, label: tr('editor.cues.manualMode'), divided: true },
    ],
    [settings.cueFlows, tr, flowSlots],
  )
  const splitAccept = sureProposals > 0 && sureProposals < proposals
  const programsReached = (programs: MarksDone['programs']) =>
    programs.length > 2
      ? tr('editor.cues.marks.programs', { count: programs.length })
      : new Intl.ListFormat(i18n.language, { type: 'conjunction' }).format(
          LIBRARIES.filter((l) => programs.includes(l)).map((l) => LIBRARY_NAME[l]),
        )
  const savedCues = Object.values(marksDone?.saved ?? {})
  const doneText = marksDone
    ? [
        // Nothing of the selection left to name when only a twin is still to put back.
        ...(savedCues.length > 0
          ? [
              tr('editor.cues.marks.savedIn', {
                cues: tr('editor.cues.marks.saved', {
                  count: savedCues.reduce((sum, n) => sum + n, 0),
                }),
                count: savedCues.length,
              }),
            ]
          : []),
        programsReached(marksDone.programs),
        ...(marksDone.pending > 0
          ? [tr('editor.cues.marks.pending', { count: marksDone.pending })]
          : []),
      ].join(' · ')
    : ''
  // In place of the boxed control once nothing is proposed. Proposals still waiting, such as the
  // doubtful ones after Solo los seguros, keep the boxed Aceptar and the line goes under it.
  const doneLine = marksDone && (
    <BatchDoneLine
      testid="cues-marks-done"
      text={doneText}
      undoLabel={tr('editor.cues.marks.undo')}
      onUndo={() => void undo(marksDone)}
      busy={busy || gridBusy}
    />
  )
  const accept = async (onlySure = false) => {
    acceptMenu.setOpen(false)
    setBusy(true)
    const session = cueSessionGeneration()
    try {
      const accepted = await acceptAutoMarks(queryClient, targets, settings, { onlySure })
      const result = await saveAcceptedMarks(queryClient, accepted, settings, writable)
      setUndoNote(null)
      const refused = result?.ok === false ? (result.program ?? 'unknown') : result?.refused
      setSaveFailed(refused ? { program: refused, forIds: idsKey } : null)
      if (session !== cueSessionGeneration()) return
      // An earlier line keeps its Deshacer: what it saved is still in the program.
      setNonePlaced(!result && accepted.length === 0 ? idsKey : null)
      if (!result?.ok) return
      // Every selected track the program got, even one the DJ edited while the save ran.
      const saved = Object.fromEntries(
        accepted.flatMap((a) =>
          result.done.mine.some((r) => r.contentId === a.contentId) ? [[a.contentId, a.cues]] : [],
        ),
      )
      keepMarksDone(
        joinMarksDone(marksDone, {
          forIds: idsKey,
          saved,
          pending: result.pending,
          programs: result.programs,
          befores: result.befores,
        }),
      )
      await handOverSaved(result.done)
      onBatchDone?.({
        kind: 'batch',
        labelKey: 'activity.cuesSaved',
        labelParams: { count: Object.keys(saved).length },
      })
    } finally {
      setBusy(false)
    }
  }
  const undo = async (done: MarksDone) => {
    setBusy(true)
    try {
      const back = await undoAcceptedMarks(queryClient, done.befores, settings, savable)
      const outcomes = new Map(back.tracks.map((t) => [t.contentId, t.outcome]))
      const count = (outcome: MarksBackOutcome) =>
        back.tracks.filter((t) => t.outcome === outcome).length
      // A failed track still has the accepted cues and a locked one waits for the Traktor
      // collection, so Deshacer stays for both. Changed and unknown ones are left as they are,
      // each said apart: a twin whose earlier cues nobody read has not changed since.
      const note = {
        skipped: count('changed'),
        unknown: count('unknown'),
        failed: count('failed') > 0,
        locked: count('locked') > 0,
        forIds: idsKey,
      }
      setUndoNote(note.skipped > 0 || note.unknown > 0 || note.failed || note.locked ? note : null)
      const kept = (id: string) => ['failed', 'locked'].includes(outcomes.get(id) ?? '')
      const left = done.befores.filter((b) => kept(b.contentId))
      keepMarksDone(
        left.length > 0
          ? {
              ...done,
              saved: Object.fromEntries(Object.entries(done.saved).filter(([id]) => kept(id))),
              programs: programsOfSave(left),
              befores: left,
            }
          : null,
      )
    } finally {
      setBusy(false)
    }
  }
  const discard = () => {
    for (const id of ids) {
      if (marks.get(id)?.kind !== 'proposed') continue
      keepAutoMark(id, { kind: 'discarded' })
      keepAutoMarkAnswered(id)
    }
  }
  const clear = async () => {
    setBusy(true)
    try {
      setCleared({ result: await clearCueDrafts(queryClient, targets, settings), forIds: idsKey })
    } finally {
      setBusy(false)
    }
  }
  const discardCleared = () => {
    forgetDrafts(shown?.cleared ?? [])
    setCleared(null)
  }
  const clearedRows = shown
    ? (
        [
          ['hot', tr('editor.cues.batch.clearedHot', { count: shown.hot }), shown.hot],
          ['calls', tr('editor.cues.batch.clearedCalls', { count: shown.calls }), shown.calls],
          ['loops', tr('editor.cues.batch.clearedLoops', { count: shown.loops }), shown.loops],
          [
            'unsaved',
            tr('editor.cues.batch.clearedUnsaved', { count: shown.unsaved }),
            shown.unsaved,
          ],
        ] as const
      ).filter(([, , n]) => n > 0)
    : []
  const save = async () => {
    setBusy(true)
    try {
      const wanted = new Set(ids)
      const done = await saveCueDrafts(
        queryClient,
        settings,
        (contentId) => wanted.has(contentId) && writable(contentId),
        writable,
      )
      if (!done) return
      setSaveFailed(done.ok ? null : { program: done.program ?? 'unknown', forIds: idsKey })
      if (!done.ok) return
      await handOverSaved(done)
    } finally {
      setBusy(false)
    }
  }
  const handOverSaved = async ({ mine, draftOf }: Extract<CueDraftsSaved, { ok: true }>) => {
    setCleared(null)
    // The selected tracks only, as the editor's own save does: a twin's comment belongs to
    // no row of the open list. Cues on Surco's own grid wait for rekordbox to analyse. The
    // batch's pending counts follow the saved cues whether or not the phrases are put after
    // a save. A grid not at hand is read for a DJ who wants those, or for a track the DJ put
    // phrases on here; nobody else pays a library read.
    // The form is moved on with the new count first, so the phrases put after a save find
    // it already there, in either mode.
    const pendingOn = new Set(unsavedNow.current.map((c) => c.contentId))
    const handOver = (saved: SavedCues[]) => {
      const recounted = recountedComments(unsavedNow.current, saved)
      if (recounted.length > 0) {
        const moved = new Map(onRecomposeComments(recounted, modeNow.current).map((c) => [c.id, c]))
        setUnsavedComments((current) => current.map((c) => moved.get(c.id) ?? c))
      }
      onSaved?.(saved)
    }
    await queryClient.invalidateQueries({ queryKey: ['rekordbox-queued-cues'] })
    await handOverSavedCues(
      mine.filter((r) => !r.provisional),
      draftOf,
      (contentId) => queryClient.getQueryData<TrackCues | null>(trackCuesQuery(contentId).queryKey),
      handOver,
      (contentId) => !!onSaved || pendingOn.has(contentId),
    ).catch((error) => window.api.logError(String(error)))
  }
  return (
    <div data-testid="cues-multi" className={SECTION_ROOT}>
      <SectionTitle
        trailing={
          <Select
            testid="cues-batch-flow"
            portal
            bare
            lead={tr('editor.cues.flow')}
            label={tr('editor.cues.flow')}
            value={manual ? MANUAL_CUE_FLOW : activeCueFlow(settings).id}
            onChange={onFlow}
            options={flowOptions}
          />
        }
      >
        {tr('editor.cues.title')}
      </SectionTitle>
      <div className={SECTION_FOOT}>
        {/* The heading, three rows and the footer, the tallest a run usually gets: rows come and go
            as it marks and saves, and the grid block below must not move under the pointer. */}
        <div data-testid="cues-marks" className="mt-3 min-h-40">
          <p className="text-sm font-medium text-fg-muted">{tr('editor.cues.marks.title')}</p>
          <div className="mt-1 text-xs">
            {marksRows
              .filter((r) => r.always || r.count > 0)
              .map((r) => (
                <BatchRow
                  key={r.kind}
                  testid={`cues-marks-row-${r.kind}`}
                  mark={<span className={`${DOT} ${r.dot}`} aria-hidden="true" />}
                  label={
                    r.detail ? (
                      <>
                        {r.label}{' '}
                        <span data-testid="cues-marks-detail" className="text-fg-dim">
                          {r.detail}
                        </span>
                      </>
                    ) : (
                      r.label
                    )
                  }
                  count={r.count}
                  onClick={r.opens ? () => onShowMarked(r.kind as AutoMarkKind) : undefined}
                >
                  {r.kind === 'unmarked' && (proposals > 0 || marksDone) && !run && (
                    <button
                      type="button"
                      data-testid="cues-marks-mark-rest"
                      aria-label={tr('editor.cues.marks.mark', { count: unmarkedIds.length })}
                      disabled={gridBusy}
                      onClick={() => onMark(unmarkedIds)}
                      className={ACTION}
                    >
                      {tr('editor.cues.marks.markRest')}
                    </button>
                  )}
                </BatchRow>
              ))}
          </div>
          {run && (
            <BatchProgress
              testid="cues-marks-progress"
              done={run.index}
              total={run.total}
              text={tr('editor.cues.marks.progress', { done: run.index + 1, total: run.total })}
              track={targets.find((t) => t.contentId === run.contentId)?.label ?? ''}
            />
          )}
          {/* While marking only the progress shows, as Marcar is hidden then: the accept would
            grow with every track the run finds breaks on, and accepting halfway would leave the
            rest unanswered. */}
          {!run && (proposals > 0 || marksDone || markableIds.length > 0) && (
            <div
              data-testid="cues-marks-footer"
              className="mt-3 flex min-h-7 flex-wrap items-center gap-3.5 text-xs"
            >
              {proposals === 0 && doneLine ? (
                doneLine
              ) : proposals === 0 ? (
                <button
                  type="button"
                  data-testid="cues-auto-mark-all"
                  data-boxed="true"
                  disabled={gridBusy}
                  onClick={() => onMark(markableIds)}
                  className={PRIMARY_BUTTON_SMALL}
                >
                  <Sparkle className="h-3.5 w-3.5" aria-hidden="true" />
                  {tr('editor.cues.marks.mark', { count: markableIds.length })}
                </button>
              ) : (
                <>
                  <div ref={acceptMenu.ref} className="relative flex">
                    <button
                      type="button"
                      data-testid="cues-batch-accept"
                      data-boxed="true"
                      disabled={busy || gridBusy}
                      onClick={() => void accept()}
                      className={splitAccept ? PRIMARY_BODY : PRIMARY_BUTTON_SMALL}
                    >
                      {tr('editor.cues.marks.accept', { count: proposals })}
                    </button>
                    {splitAccept && (
                      <button
                        type="button"
                        data-testid="cues-batch-accept-options"
                        ref={acceptMenu.toggleRef}
                        disabled={busy || gridBusy}
                        aria-label={tr('editor.cues.marks.acceptOptions')}
                        aria-haspopup="menu"
                        aria-expanded={acceptMenu.open}
                        onClick={() => acceptMenu.setOpen((v) => !v)}
                        className={PRIMARY_TOGGLE}
                      >
                        <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    )}
                    {splitAccept && acceptMenu.open && !gridBusy && (
                      <div
                        ref={acceptMenu.menuRef}
                        data-bare={acceptMenu.keyed}
                        role="menu"
                        aria-label={tr('editor.cues.marks.acceptOptions')}
                        onKeyDown={acceptMenu.onMenuKeyDown}
                        className={OPTIONS_MENU}
                      >
                        <button
                          type="button"
                          data-testid="cues-batch-accept-all"
                          role="menuitem"
                          onClick={() => void accept()}
                          className={OPTIONS_ITEM}
                        >
                          {tr('editor.cues.marks.acceptAll', { count: proposals })}
                          <span className="ml-auto tabular-nums text-fg-faint">{proposals}</span>
                        </button>
                        <button
                          type="button"
                          data-testid="cues-batch-accept-sure"
                          role="menuitem"
                          onClick={() => void accept(true)}
                          className={OPTIONS_ITEM}
                        >
                          {tr('editor.cues.marks.acceptSure', { count: sureProposals })}
                          <span className="ml-auto tabular-nums text-fg-faint">
                            {sureProposals}
                          </span>
                        </button>
                      </div>
                    )}
                  </div>
                  <button
                    type="button"
                    data-testid="cues-batch-discard"
                    disabled={busy || gridBusy}
                    onClick={discard}
                    className="press text-xs text-fg-dim hover:text-fg disabled:opacity-40"
                  >
                    {tr('editor.cues.auto.drop')}
                  </button>
                </>
              )}
            </div>
          )}
          {!run && proposals > 0 && doneLine && <div className="mt-2">{doneLine}</div>}
          {nonePlaced === idsKey && proposals > 0 && (
            <p data-testid="cues-marks-none-placed" className="mt-2 text-xs text-warn">
              {tr('editor.cues.marks.nonePlaced')}
            </p>
          )}
          {undoNote?.failed && (
            <p data-testid="cues-marks-undo-failed" className="mt-2 text-xs text-warn">
              {tr('editor.cues.marks.undoFailed')}
            </p>
          )}
          {undoNote?.locked && (
            <p data-testid="cues-marks-undo-locked" className="mt-2 text-xs text-warn">
              {tr('editor.playlists.unconfirmed')}
            </p>
          )}
          {!!undoNote?.skipped && (
            <p data-testid="cues-marks-undo-skipped" className="mt-2 text-xs text-warn">
              {tr('editor.cues.marks.undoSkipped', { count: undoNote.skipped })}
            </p>
          )}
          {!!undoNote?.unknown && (
            <p data-testid="cues-marks-undo-unknown" className="mt-2 text-xs text-warn">
              {tr('editor.cues.marks.undoUnknown', { count: undoNote.unknown })}
            </p>
          )}
        </div>
        {settings.cuePhrasesShown && (
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <button
              type="button"
              data-testid="cues-batch-phrases"
              disabled={phrasing || busy || gridBusy}
              onClick={() => void putPhrases()}
              className={WORD}
            >
              {tr('editor.cues.batch.phrases')}
            </button>
          </div>
        )}
        {phrased && (
          <p className="mt-2 text-xs text-fg-dim">
            <span data-testid="cues-batch-phrases-done">
              {tr('editor.cues.batch.phrasesDone', { count: phrased.done })}
            </span>
            {phrased.skipped > 0 && (
              <>
                {' · '}
                <span data-testid="cues-batch-phrases-skipped">
                  {tr('editor.cues.batch.phrasesSkipped', { count: phrased.skipped })}
                </span>
              </>
            )}
          </p>
        )}
        {unsavedComments.length > 0 && (
          <div className="mt-3 grid gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <div ref={commentsMenu.ref} className="relative flex items-center gap-0.5">
                <button
                  type="button"
                  data-testid="cues-batch-comments-save"
                  disabled={busy && !progress}
                  aria-label={progress ? tr('common.cancel') : undefined}
                  aria-describedby={progress ? progressId : undefined}
                  onClick={() =>
                    progress ? void window.api.cues.cancelComments() : void saveComments()
                  }
                  className={`${WORD} group`}
                >
                  <span data-testid="cues-batch-comments-labels" className="relative grid">
                    <span
                      aria-hidden={!!progress}
                      className={`[grid-area:1/1] ${progress ? 'invisible' : ''}`}
                    >
                      {tr('editor.cues.batch.saveComments', { count: unsavedComments.length })}
                    </span>
                    <span
                      data-testid="cues-batch-comments-sizer"
                      aria-hidden="true"
                      className="invisible tabular-nums [grid-area:1/1]"
                    >
                      {tr('editor.cues.batch.savingComments', {
                        done: progress?.total ?? unsavedComments.length,
                        total: progress?.total ?? unsavedComments.length,
                      })}
                    </span>
                    <span
                      id={progressId}
                      data-testid="cues-batch-comments-progress"
                      aria-hidden={!progress}
                      className={`[grid-area:1/1] tabular-nums ${progress ? 'group-hover:invisible group-focus-visible:invisible' : 'invisible'}`}
                    >
                      {progress &&
                        tr('editor.cues.batch.savingComments', {
                          done: progress.done,
                          total: progress.total,
                        })}
                    </span>
                    <span
                      aria-hidden="true"
                      className={`[grid-area:1/1] invisible ${progress ? 'group-hover:visible group-focus-visible:visible' : ''}`}
                    >
                      {tr('common.cancel')}
                    </span>
                  </span>
                </button>
                <button
                  type="button"
                  data-testid="cues-batch-comments-options"
                  ref={commentsMenu.toggleRef}
                  disabled={busy}
                  aria-label={tr('editor.cues.batch.commentsWhere')}
                  aria-haspopup="menu"
                  aria-expanded={commentsMenu.open}
                  onClick={() => commentsMenu.setOpen((v) => !v)}
                  className={WORD}
                >
                  <ChevronDown className="h-3 w-3" aria-hidden="true" />
                </button>
                {commentsMenu.open && (
                  <div
                    ref={commentsMenu.menuRef}
                    data-bare={commentsMenu.keyed}
                    role="menu"
                    aria-label={tr('editor.cues.batch.commentsWhere')}
                    onKeyDown={commentsMenu.onMenuKeyDown}
                    className={OPTIONS_MENU}
                  >
                    <fieldset className="min-w-0">
                      {commentOption('to-file', 'commentsToFile', settings.commentsToFile, () =>
                        pickToFile(true),
                      )}
                      {commentOption(
                        'rekordbox-only',
                        'commentsRekordboxOnly',
                        !settings.commentsToFile,
                        () => pickToFile(false),
                      )}
                    </fieldset>
                    <fieldset className="mt-1 min-w-0 border-t border-[var(--color-line)] pt-1">
                      {commentOption('prepend', 'commentsPrepend', mode === 'prepend', () =>
                        pickReplace(false),
                      )}
                      {commentOption('replace', 'commentsReplace', mode === 'replace', () =>
                        pickReplace(true),
                      )}
                    </fieldset>
                  </div>
                )}
              </div>
              <button
                type="button"
                data-testid="cues-batch-comments-discard"
                disabled={busy}
                onClick={discardComments}
                className="press -ml-2 px-2 py-1.5 text-xs text-fg-dim hover:text-fg disabled:opacity-40 disabled:hover:text-fg-dim"
              >
                {tr('editor.cues.batch.clearDiscard')}
              </button>
            </div>
            {commentsFailed !== null && (
              <p data-testid="cues-batch-comments-failed" className="text-xs text-warn">
                {commentsFailed === 'rekordbox'
                  ? tr('editor.cues.saveFailed')
                  : tr('editor.cues.batch.commentsFileFailed', { count: commentsFailed })}
              </p>
            )}
          </div>
        )}
        <GridBatchBlock
          targets={targets}
          checkOf={gridCheckOf}
          onShowInList={onShowBadGrid}
          onShowReview={onShowGridReview}
          reviewComing={gridReviewComing}
          onOpen={onOpenGridTrack}
          inReview={inReview}
        />
        <div className="mt-5 flex min-h-7 items-center">
          <button
            type="button"
            data-testid="cues-batch-clear"
            disabled={busy || gridBusy || (shown?.cleared.length ?? 0) > 0}
            onClick={() => void clear()}
            className="press -ml-2 px-2 py-1.5 text-xs text-fg-dim hover:text-fg disabled:opacity-40 disabled:hover:text-fg-dim"
          >
            {tr('editor.cues.clearAll')}
          </button>
        </div>
        {clearedRows.length > 0 && (
          <dl data-testid="cues-batch-cleared" className="mt-3 grid gap-1 text-xs">
            {clearedRows.map(([kind, label]) => (
              <div key={kind} data-testid={`cues-batch-cleared-${kind}`}>
                <dt className={kind === 'unsaved' ? 'text-warn' : 'text-fg-dim'}>{label}</dt>
              </div>
            ))}
          </dl>
        )}
        {reachesOthers && (
          <div
            data-testid="cues-batch-twins"
            className="mt-3 rounded-lg border border-[var(--color-line)] text-xs"
          >
            <p className="px-3 pt-2.5 pb-1.5 text-fg-dim">{tr('editor.cues.batch.twinsTitle')}</p>
            <dl>
              {reach.map(({ library, tracks, kept }) => (
                <div
                  key={library}
                  data-testid={`cues-batch-twin-${library}`}
                  className="grid grid-cols-[5.5rem_3rem_minmax(0,1fr)] items-baseline gap-2 border-t border-[var(--color-line)] px-3 py-2"
                >
                  <dt className="text-fg">{LIBRARY_NAME[library]}</dt>
                  <dd className="tabular-nums text-fg">{tracks}</dd>
                  <dd className="text-warn">
                    {kept > 0 && tr('editor.cues.batch.twinsUnsaved', { count: kept })}
                  </dd>
                </div>
              ))}
            </dl>
          </div>
        )}
        {(unsaved.size > 0 || clearDiscardable) && (
          <div className="mt-3 grid gap-2">
            <div className="flex flex-wrap items-center gap-2">
              {unsaved.size > 0 && (
                <button
                  type="button"
                  data-testid="cues-batch-save"
                  disabled={busy || gridBusy}
                  onClick={() => void save()}
                  className={WORD}
                >
                  {tr(reachesOthers ? 'editor.cues.saveAllMixed' : saveAllKey(unsaved), {
                    count: unsaved.size,
                  })}
                </button>
              )}
              {clearDiscardable && (
                <button
                  type="button"
                  data-testid="cues-batch-clear-discard"
                  disabled={gridBusy}
                  onClick={discardCleared}
                  className="press px-2 py-1.5 text-xs text-fg-dim hover:text-fg disabled:opacity-40 disabled:hover:text-fg-dim"
                >
                  {tr('editor.cues.batch.clearDiscard')}
                </button>
              )}
            </div>
          </div>
        )}
        {/* Outside the drafts row: an accept held back for a Traktor collection not confirmed
          leaves drafts that row does not count. */}
        {failed && (
          <p data-testid="cues-batch-save-failed" className="mt-2 text-xs text-warn">
            {tr(failed === 'unknown' ? 'quit.saveFailed' : SAVE_FAILED[failed])}
          </p>
        )}
      </div>
    </div>
  )
}
