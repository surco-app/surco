import type { createMenuT } from './i18n'

interface QuitGuardDeps {
  // How many conversions are running right now.
  count: () => number
  batchOpen?: () => boolean
  // Whether a USB export is running right now.
  exporting?: () => boolean
  unsavedCues?: () => number
  // Whether the list's player or a deck is sounding right now.
  playing?: () => boolean
  // Whether an audio input is being recorded right now.
  recording?: () => boolean
  // Whether a recording is waiting for the sound. It is stopped with no question.
  waiting?: () => boolean
  // Ask the user whether to quit anyway; resolves true to go ahead.
  confirm: (
    running: number,
    exporting: boolean,
    unsavedCues: number,
    playing: boolean,
    recording: boolean,
  ) => Promise<boolean>
  // Once the user agreed: stop the USB export and the recording, and resolve when both have
  // finished their files.
  settle?: () => Promise<void>
  // How long the close waits for settle before going ahead anyway.
  settleMs?: number
  writing?: () => boolean
  finishWriting?: () => Promise<void>
  // The page may still be preparing a cue save when the user agrees; a write queued after
  // `writing` was checked would not be waited for, so new ones are closed off first.
  onConfirm?: () => void
}

export interface QuitGuard {
  // Whether this close has to stop and ask. False once nothing is converting or exporting,
  // or once the user has already agreed to quit, so the re-close falls straight through.
  mustAsk: () => boolean
  // Raise the question (at most one dialog at a time); resolves true to close now.
  ask: () => Promise<boolean>
}

// Long enough for the track being copied and the databases on a slow stick; short enough
// that a baken that never reports cannot keep the app from quitting.
const SETTLE_MS = 60_000

// Closing mid-batch killed the running conversions and dropped everything still queued
// without a word, so the DJ came back to a half-converted crate with no sign of where it
// stopped. This decides whether a close stops to ask first; the window wiring stays in
// index.ts, and the decision is testable on its own.
// A USB export is asked about too: quitting under it left baken writing the stick with no
// .sync files and no memory, so a confirmed quit first stops it and waits for its report.
export function createQuitGuard(deps: QuitGuardDeps): QuitGuard {
  let confirmed = false
  const exporting = (): boolean => deps.exporting?.() ?? false
  // ⌘Q can land on the window while the X's dialog is already up. Sharing the one
  // promise keeps that from stacking a second dialog over the first.
  let asking: Promise<boolean> | null = null
  const writing = (): boolean => deps.writing?.() ?? false
  const unsavedCues = (): number => deps.unsavedCues?.() ?? 0
  const playing = (): boolean => deps.playing?.() ?? false
  const recording = (): boolean => deps.recording?.() ?? false
  const waiting = (): boolean => deps.waiting?.() ?? false
  const running = (): number => Math.max(deps.count(), deps.batchOpen?.() ? 1 : 0)
  const within = async (work: (() => Promise<void>) | undefined): Promise<void> => {
    if (!work) return
    let timer: NodeJS.Timeout | undefined
    const timeout = new Promise<void>((r) => {
      timer = setTimeout(r, deps.settleMs ?? SETTLE_MS)
    })
    await Promise.race([work(), timeout])
    clearTimeout(timer)
  }
  const settle = async (): Promise<void> => {
    await within(deps.settle)
    if (writing()) await within(deps.finishWriting)
  }
  return {
    mustAsk: () =>
      !confirmed &&
      (running() > 0 ||
        exporting() ||
        recording() ||
        waiting() ||
        writing() ||
        unsavedCues() > 0 ||
        playing()),
    async ask() {
      const quiet =
        running() === 0 && !exporting() && !recording() && unsavedCues() === 0 && !playing()
      asking ??= (
        quiet
          ? Promise.resolve(true)
          : deps.confirm(running(), exporting(), unsavedCues(), playing(), recording())
      )
        .then(async (quit) => {
          if (quit) {
            deps.onConfirm?.()
            await settle()
          }
          return quit
        })
        .finally(() => {
          asking = null
        })
      const quit = await asking
      if (quit) confirmed = true
      return quit
    },
  }
}

export function quitDialog(
  t: ReturnType<typeof createMenuT>,
  running: number,
  exporting: boolean,
  unsavedCues: number,
  playing: boolean,
  recording: boolean,
) {
  const details = [
    running > 0 ? t('quitBusyDetail').replace('{n}', String(running)) : null,
    exporting ? t('quitUsbDetail') : null,
    recording ? t('quitRecordingDetail') : null,
    unsavedCues > 0 ? t('quitCuesDetail') : null,
  ]
  // Music playing is only the headline when nothing else is lost: the other questions already
  // stop the quit, and the music stops with it either way.
  const onlyPlaying = playing && running === 0 && !exporting && !recording && unsavedCues === 0
  return {
    type: 'warning' as const,
    message: onlyPlaying
      ? t('quitPlayingMessage')
      : running > 0
        ? t('quitBusyMessage')
        : exporting
          ? t('quitUsbMessage')
          : recording
            ? t('quitRecordingMessage')
            : t('quitCuesMessage'),
    detail: details.filter(Boolean).join('\n\n'),
    buttons: [
      onlyPlaying ? t('quitPlayingConfirm') : t('quitBusyConfirm'),
      onlyPlaying
        ? t('quitPlayingCancel')
        : running > 0
          ? t('quitBusyCancel')
          : exporting
            ? t('quitUsbCancel')
            : recording
              ? t('quitRecordingCancel')
              : t('quitCuesCancel'),
    ],
    // Keep converting is the default: an absent-minded Return on this dialog must
    // not be what throws away a batch that has been running for minutes.
    defaultId: 1,
    cancelId: 1,
  }
}
