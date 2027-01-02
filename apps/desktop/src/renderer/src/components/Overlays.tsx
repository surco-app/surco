import { useQueryClient } from '@tanstack/react-query'
import type React from 'react'
import { Suspense, useMemo } from 'react'
import { effectiveMeta } from '../../../shared/customFields'
import { DJ_PROGRAMS, type DjProgram } from '../../../shared/djProgram'
import { formatExtension, resolveJobFormat } from '../../../shared/format'
import { isLibraryTrack } from '../../../shared/trackOrigin'
import type {
  FormatSetting,
  PlaylistLibrary,
  PlaylistSource,
  Settings,
  SourceNode,
  ThemePref,
  TrackMetadata,
} from '../../../shared/types'
import type { ActiveModal } from '../hooks/useOverlays'
import { readAllTracksOf } from '../hooks/useSourceBrowser'
import { cachedSpectrumOf } from '../hooks/useSpectrogram'
import type { Command, PaletteTree } from '../lib/commands'
import { lazyChunk } from '../lib/lazyChunk'
import type { MoveList, MoveSpot } from '../lib/moveTo'
import { isMacOS } from '../lib/platform'
import { withCachedQualityTag } from '../lib/qualityTag'
import { sourceCollectionOptions } from '../lib/sourcePrograms'
import { libraryToCompare, tracksToCompare } from '../lib/tracksToCompare'
import type { TrackItem } from '../types'
import { ConfirmDialog } from './ConfirmDialog'
import { ModalExit } from './ModalShell'
import { RecoveryDialog } from './RecoveryDialog'

// On-demand overlays: none is part of the first paint (each renders only behind its
// activeModal branch), so each is split into its own chunk and kept out of the startup
// parse, loading the first time the user opens it. The .then unwraps the named export
// React.lazy needs as a default.
const SettingsModal = lazyChunk(() =>
  import('./SettingsModal').then((m) => ({ default: m.SettingsModal })),
)
const OnboardingWizard = lazyChunk(() =>
  import('./OnboardingWizard').then((m) => ({ default: m.OnboardingWizard })),
)
const DonateNudgeModal = lazyChunk(() =>
  import('./DonateNudgeModal').then((m) => ({ default: m.DonateNudgeModal })),
)
const WhatsNewModal = lazyChunk(() =>
  import('./WhatsNewModal').then((m) => ({ default: m.WhatsNewModal })),
)
const HelpModal = lazyChunk(() => import('./HelpModal').then((m) => ({ default: m.HelpModal })))
const FeedbackModal = lazyChunk(() =>
  import('./FeedbackModal').then((m) => ({ default: m.FeedbackModal })),
)
const LoudnessHelpModal = lazyChunk(() =>
  import('./LoudnessHelpModal').then((m) => ({ default: m.LoudnessHelpModal })),
)
const FindReplaceModal = lazyChunk(() =>
  import('./FindReplaceModal').then((m) => ({ default: m.FindReplaceModal })),
)
const StripNumberingModal = lazyChunk(() =>
  import('./StripNumberingModal').then((m) => ({ default: m.StripNumberingModal })),
)
const RenameModal = lazyChunk(() =>
  import('./RenameModal').then((m) => ({ default: m.RenameModal })),
)
const InfoModal = lazyChunk(() => import('./InfoModal').then((m) => ({ default: m.InfoModal })))
const ExportModal = lazyChunk(() =>
  import('./ExportModal').then((m) => ({ default: m.ExportModal })),
)
const RecorderModal = lazyChunk(() =>
  import('./RecorderModal').then((m) => ({ default: m.RecorderModal })),
)
const VinylLabelModal = lazyChunk(() =>
  import('./VinylLabelModal').then((m) => ({ default: m.VinylLabelModal })),
)
const CommandPalette = lazyChunk(() =>
  import('./CommandPalette').then((m) => ({ default: m.CommandPalette })),
)

const NOTHING_MOVED: readonly string[] = []
const MoveToModal = lazyChunk(() =>
  import('./MoveToModal').then((m) => ({ default: m.MoveToModal })),
)

interface Props {
  activeModal: ActiveModal
  settings: Settings | null
  selected: TrackItem | null
  // The scope a bulk overlay acts on: the selection, or the visible list when nothing is
  // selected.
  bulkTracks: TrackItem[]
  bulkScope: 'visible' | 'selected'
  // The files a collection export wrote, asked about again (see useLibraryHeld).
  onExported?: (paths: string[]) => void
  visibleTracks: TrackItem[]
  // Called lazily, only when the palette actually opens — building the registry is not
  // free and every other overlay ignores it.
  getCommands: () => Command[]
  // The editor's one-shot format pick, which decides the extension the rename preview shows.
  editorFormatRef: React.RefObject<FormatSetting | null>
  close: () => void
  // Dismisses the palette only if it is STILL the active modal: a command's run() may have
  // opened another overlay, and closing blindly would clobber it.
  closeIfPalette: () => void
  onFinishRecording: (name: string, then: 'split' | 'add') => void
  onNameRecording: (path: string, name: string) => void
  // Settings closes through its own handler: it must also drop any live theme preview, or
  // a previewed-but-unsaved theme would stick after the modal is gone.
  closeSettings: () => void
  saveSettings: (patch: Partial<Settings>) => void
  setSettings: React.Dispatch<React.SetStateAction<Settings | null>>
  setThemePreview: (pref: ThemePref | null) => void
  finishOnboarding: (patch: Partial<Settings>) => void
  deriveTracksUndoable: (patches: { id: string; meta: Partial<TrackMetadata> }[]) => void
  updateTrack: (id: string, patch: Partial<TrackItem>) => void
  revealSelection: (id: string) => void
  // Read only while the move is being asked, since it lists every row of the playlist.
  getMoveList: () => MoveList
  onMoveTo: (rows: string[], spot: MoveSpot, wholeBlocks: boolean) => void
  paletteTrees: PaletteTree[]
  goToPlaylist: (source: PlaylistSource, node: SourceNode, folders: string[]) => void
  playlistLibraries?: PlaylistLibrary[]
  cueTrack?: { contentId: string; label: string }
  cueProgram?: DjProgram
  similarListening?: { done: number; total: number } | null
}

// Every overlay the app can raise, and the one place that decides which is up. Split out of
// App, where these ten branches were 90 lines of JSX wedged between the layout and the
// toasts; nothing here holds state — activeModal decides, App owns the handlers.
export function Overlays({
  activeModal,
  settings,
  selected,
  bulkTracks,
  bulkScope,
  onExported,
  visibleTracks,
  getCommands,
  editorFormatRef,
  close,
  closeIfPalette,
  onFinishRecording,
  onNameRecording,
  closeSettings,
  saveSettings,
  setSettings,
  setThemePreview,
  finishOnboarding,
  deriveTracksUndoable,
  updateTrack,
  revealSelection,
  getMoveList,
  onMoveTo,
  paletteTrees,
  goToPlaylist,
  playlistLibraries,
  cueTrack,
  cueProgram,
  similarListening,
}: Props): React.JSX.Element {
  const queryClient = useQueryClient()
  const paletteOpen = activeModal?.type === 'palette'
  const paletteCommands = useMemo(
    () => (paletteOpen ? getCommands() : []),
    [paletteOpen, getCommands],
  )
  // Each run bumps its command's counter, so the palette can float the user's habits up the
  // filtered list. It lived inline in the JSX prop below — a state write dressed as markup.
  const recordCommandRun = (id: string): void =>
    saveSettings({
      commandUsage: {
        ...(settings?.commandUsage ?? {}),
        [id]: (settings?.commandUsage?.[id] ?? 0) + 1,
      },
    })

  return (
    <Suspense fallback={null}>
      <ModalExit>
        {activeModal?.type === 'settings' && settings && (
          <SettingsModal
            settings={settings}
            onClose={closeSettings}
            onSave={saveSettings}
            onPreviewTheme={setThemePreview}
            onSettingsReplaced={setSettings}
            initialTab={activeModal.tab}
            initialProgram={activeModal.program}
            incoming={activeModal.incoming}
            playlistLibraries={playlistLibraries}
            cueTrack={cueTrack}
            cueProgram={cueProgram}
            similarListening={similarListening}
          />
        )}
      </ModalExit>

      {activeModal?.type === 'onboarding' && settings && (
        <OnboardingWizard
          settings={settings}
          onFinish={finishOnboarding}
          onSettingsReplaced={setSettings}
        />
      )}

      <ModalExit>
        {activeModal?.type === 'donateNudge' && (
          <DonateNudgeModal
            conversionCount={settings?.conversionCount ?? 0}
            onClose={(dismissForever) => {
              if (dismissForever) saveSettings({ donateNudgeDismissed: true })
              close()
            }}
          />
        )}
      </ModalExit>

      <ModalExit>
        {activeModal?.type === 'whatsNew' && (
          <WhatsNewModal lastSeen={activeModal.lastSeen} onClose={close} />
        )}
      </ModalExit>

      <ModalExit>{activeModal?.type === 'help' && <HelpModal onClose={close} />}</ModalExit>
      <ModalExit>
        {activeModal?.type === 'feedback' && (
          <FeedbackModal error={activeModal.error} stack={activeModal.stack} onClose={close} />
        )}
      </ModalExit>
      <ModalExit>
        {activeModal?.type === 'loudnessHelp' && <LoudnessHelpModal onClose={close} />}
      </ModalExit>
      <ModalExit>
        {activeModal?.type === 'findReplace' && (
          <FindReplaceModal
            tracks={bulkTracks}
            scope={bulkScope}
            customFields={settings?.customFields}
            onApply={deriveTracksUndoable}
            onClose={close}
          />
        )}
      </ModalExit>
      <ModalExit>
        {activeModal?.type === 'stripNumbering' && (
          <StripNumberingModal tracks={bulkTracks} onApply={deriveTracksUndoable} onClose={close} />
        )}
      </ModalExit>
      <ModalExit>
        {activeModal?.type === 'rename' && selected && (
          <RenameModal
            meta={withCachedQualityTag(
              effectiveMeta(selected, settings?.customFields ?? []),
              selected,
              queryClient,
              settings?.importFields,
            )}
            customFields={settings?.customFields ?? []}
            initialFormat={settings?.filenameFormat ?? '{artist} - {title}'}
            extension={formatExtension(
              resolveJobFormat(
                editorFormatRef.current ?? settings?.outputFormat ?? 'aiff',
                selected.inputPath,
                'aiff',
                editorFormatRef.current === null && (settings?.keepMp3Sources ?? false),
                isLibraryTrack(selected),
                editorFormatRef.current !== null,
                cachedSpectrumOf(queryClient, selected.inputPath)?.codec,
              ),
              selected.inputPath,
            )}
            onApply={(outputName) => updateTrack(selected.id, { outputName })}
            onClose={close}
          />
        )}
      </ModalExit>
      <ModalExit>
        {activeModal?.type === 'info' && <InfoModal track={activeModal.track} onClose={close} />}
      </ModalExit>
      <ModalExit>
        {activeModal?.type === 'export' && (
          <ExportModal
            tracks={bulkTracks}
            scope={bulkScope}
            onClose={close}
            onExported={onExported}
          />
        )}
      </ModalExit>
      <ModalExit>
        {activeModal?.type === 'recovery' && (
          <RecoveryDialog program={activeModal.program} hold={activeModal.hold} onClose={close} />
        )}
      </ModalExit>
      <ModalExit>
        {activeModal?.type === 'recorder' && (
          <RecorderModal onClose={close} onFinish={onFinishRecording} onName={onNameRecording} />
        )}
      </ModalExit>
      <ModalExit>
        {activeModal?.type === 'vinylLabel' && settings && (
          <VinylLabelModal
            settings={settings}
            tracks={tracksToCompare(selected, visibleTracks)}
            // Of what is in the rail, each read on its own: one that is not there or cannot be
            // read leaves the rest, and Music, which is slow, holds nobody back.
            library={() => {
              const shown = (source: PlaylistSource): boolean =>
                !settings.hiddenSources?.includes(source)
              const programs = DJ_PROGRAMS.filter(shown).map((p) =>
                queryClient.fetchQuery(sourceCollectionOptions(p)),
              )
              const music =
                isMacOS() && shown('appleMusic')
                  ? [
                      queryClient
                        .fetchQuery({
                          // A key of its own: under the one of the list, last session's snapshot
                          // would answer while Music is still being read.
                          queryKey: ['vinyl-library', 'appleMusic'],
                          queryFn: readAllTracksOf('appleMusic'),
                          staleTime: 60_000,
                        })
                        .then((entries) =>
                          entries.flatMap((e) =>
                            e.path && !e.separator
                              ? [
                                  {
                                    path: e.path,
                                    title: e.preview?.title ?? '',
                                    artist: e.preview?.artist ?? '',
                                  },
                                ]
                              : [],
                          ),
                        ),
                    ]
                  : []
              return [...programs, ...music].map((read) =>
                read.then((one) => libraryToCompare([one])),
              )
            }}
            onSave={saveSettings}
            onClose={close}
          />
        )}
      </ModalExit>
      <ModalExit>
        {activeModal?.type === 'confirm' && (
          <ConfirmDialog
            title={activeModal.confirm.title}
            message={activeModal.confirm.message}
            items={activeModal.confirm.items}
            confirmLabel={activeModal.confirm.confirmLabel}
            cancelLabel={activeModal.confirm.cancelLabel}
            confirmDisabled={activeModal.confirm.confirmDisabled}
            destructive={activeModal.confirm.destructive}
            dontAskAgainLabel={activeModal.confirm.dontAskAgainLabel}
            onConfirm={activeModal.confirm.onConfirm}
            onCancel={activeModal.confirm.onCancel}
            onClose={close}
          />
        )}
      </ModalExit>

      {activeModal?.type === 'palette' && (
        <CommandPalette
          commands={paletteCommands}
          // Searching by title/artist turns ⌘K into a jump-to-track launcher over the
          // visible list; picking a track selects and scrolls to it, then the palette
          // closes itself (runAt → onClose) like any other command.
          tracks={visibleTracks}
          onGoToTrack={revealSelection}
          playlists={paletteTrees}
          onGoToPlaylist={goToPlaylist}
          usage={settings?.commandUsage ?? {}}
          // Learn from each run so the next filtered list floats the user's habits up.
          onRunCommand={recordCommandRun}
          // A command's run() may itself open another modal (settings, find & replace,
          // export…). Closing the palette must not clobber that: only dismiss it when the
          // palette is still the active modal, so a command that navigated elsewhere wins.
          onClose={closeIfPalette}
        />
      )}
      {activeModal?.type === 'moveTo' && (
        <MoveToModal
          list={getMoveList()}
          picked={activeModal.rows}
          onMove={(spot, wholeBlocks) => onMoveTo(activeModal.rows, spot, wholeBlocks)}
          onClose={close}
        />
      )}
      {activeModal?.type === 'addAt' && (
        <MoveToModal
          list={activeModal.request.list}
          picked={NOTHING_MOVED}
          adding={activeModal.request.adding}
          onMove={activeModal.request.onPick}
          onClose={close}
        />
      )}
    </Suspense>
  )
}
