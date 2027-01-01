import { describe, expect, it, vi } from 'vitest'
import { createQuitGuard, quitDialog } from './quitGuard'

// Closing mid-batch used to kill the running conversions and silently drop everything
// still queued: the DJ came back to a half-converted crate with no sign of where it
// stopped. The guard decides whether a close stops to ask first.
describe('createQuitGuard', () => {
  // A quiet app must close on the first click — never raise a dialog to say "nothing is
  // running", which is the kind of prompt that trains people to dismiss on reflex.
  it('does not ask when nothing is converting', () => {
    const confirm = vi.fn()
    const guard = createQuitGuard({ count: () => 0, confirm })
    expect(guard.mustAsk()).toBe(false)
    expect(confirm).not.toHaveBeenCalled()
  })

  it('asks while a conversion is running, and reports how many', async () => {
    const confirm = vi.fn().mockResolvedValue(false)
    const guard = createQuitGuard({ count: () => 3, confirm })
    expect(guard.mustAsk()).toBe(true)
    expect(await guard.ask()).toBe(false)
    expect(confirm).toHaveBeenCalledWith(3, false, 0, false, false)
  })

  it('asks while a batch is open even when no track is in main at that instant', async () => {
    const confirm = vi.fn().mockResolvedValue(false)
    const guard = createQuitGuard({ count: () => 0, batchOpen: () => true, confirm })
    expect(guard.mustAsk()).toBe(true)
    expect(await guard.ask()).toBe(false)
    expect(confirm).toHaveBeenCalledWith(1, false, 0, false, false)
  })

  // A USB export runs in main: quitting without asking left baken writing the stick with
  // no app, no .sync files and no memory of the export.
  it('asks while a USB export runs, even with nothing converting', async () => {
    const confirm = vi.fn().mockResolvedValue(false)
    const guard = createQuitGuard({ count: () => 0, exporting: () => true, confirm })
    expect(guard.mustAsk()).toBe(true)
    expect(await guard.ask()).toBe(false)
    expect(confirm).toHaveBeenCalledWith(0, true, 0, false, false)
  })

  it('asks before closing with unsaved cues, even with nothing converting, so a forgotten Guardar is never lost', async () => {
    const confirm = vi.fn().mockResolvedValue(false)
    const guard = createQuitGuard({ count: () => 0, unsavedCues: () => 2, confirm })
    expect(guard.mustAsk()).toBe(true)
    expect(await guard.ask()).toBe(false)
    expect(confirm).toHaveBeenCalledWith(0, false, 2, false, false)
  })

  // Quitting cut the music in the middle of a set with no word, as rekordbox never does: a
  // stray ⌘Q while a track plays stops the room.
  it('asks while something plays, even with nothing else at stake', async () => {
    const confirm = vi.fn().mockResolvedValue(false)
    const guard = createQuitGuard({ count: () => 0, playing: () => true, confirm })
    expect(guard.mustAsk()).toBe(true)
    expect(await guard.ask()).toBe(false)
    expect(confirm).toHaveBeenCalledWith(0, false, 0, true, false)
  })

  // A confirmed quit keeps what was recorded, but the rest of the record is never recorded.
  it('asks while a recording runs, even with nothing else at stake', async () => {
    const confirm = vi.fn().mockResolvedValue(false)
    const guard = createQuitGuard({ count: () => 0, recording: () => true, confirm })
    expect(guard.mustAsk()).toBe(true)
    expect(await guard.ask()).toBe(false)
    expect(confirm).toHaveBeenCalledWith(0, false, 0, false, true)
  })

  // Nothing has sounded, so nothing is lost, but it could sound while Surco goes and leave a file
  // nobody knows of.
  it('stops a recording that waits for the sound without asking, and waits for its answer', async () => {
    let waiting = true
    let finish: () => void = () => {}
    const confirm = vi.fn()
    const guard = createQuitGuard({
      count: () => 0,
      waiting: () => waiting,
      settle: () =>
        new Promise<void>((r) => {
          finish = () => {
            waiting = false
            r()
          }
        }),
      confirm,
    })
    expect(guard.mustAsk()).toBe(true)
    let gone = false
    const quitting = guard.ask().then((quit) => {
      gone = quit
    })
    await new Promise((r) => setTimeout(r, 5))
    expect(gone).toBe(false)
    finish()
    await quitting
    expect(gone).toBe(true)
    expect(confirm).not.toHaveBeenCalled()
    expect(guard.mustAsk()).toBe(false)
  })

  it('closes on the first click once nothing plays', () => {
    const guard = createQuitGuard({ count: () => 0, playing: () => false, confirm: vi.fn() })
    expect(guard.mustAsk()).toBe(false)
  })

  it('closes without asking once no track has unsaved cues', () => {
    const confirm = vi.fn()
    const guard = createQuitGuard({ count: () => 0, unsavedCues: () => 0, confirm })
    expect(guard.mustAsk()).toBe(false)
  })

  // The window closes only once the export has stopped and reported, so its last writes
  // land before the process goes.
  it('waits for the export to settle before letting the close through', async () => {
    let settled = false
    let finish: () => void = () => {}
    const settle = vi.fn(
      () =>
        new Promise<void>((r) => {
          finish = () => {
            settled = true
            r()
          }
        }),
    )
    const guard = createQuitGuard({
      count: () => 0,
      exporting: () => true,
      confirm: async () => true,
      settle,
    })
    const quitting = guard.ask()
    await new Promise((r) => setTimeout(r, 5))
    expect(settle).toHaveBeenCalledTimes(1)
    finish()
    expect(await quitting).toBe(true)
    expect(settled).toBe(true)
  })

  // A baken that never reports must not make the app impossible to quit.
  it('gives up waiting after settleMs', async () => {
    vi.useFakeTimers()
    try {
      const guard = createQuitGuard({
        count: () => 0,
        exporting: () => true,
        confirm: async () => true,
        settle: () => new Promise<void>(() => {}),
        settleMs: 1000,
      })
      const quitting = guard.ask()
      await vi.advanceTimersByTimeAsync(1000)
      expect(await quitting).toBe(true)
    } finally {
      vi.useRealTimers()
    }
  })

  it('waits for a rekordbox write to finish without asking, so the XML never lands without its rows', async () => {
    let writing = true
    let finish: () => void = () => {}
    const confirm = vi.fn()
    const guard = createQuitGuard({
      count: () => 0,
      writing: () => writing,
      finishWriting: () =>
        new Promise<void>((r) => {
          finish = () => {
            writing = false
            r()
          }
        }),
      confirm,
    })
    expect(guard.mustAsk()).toBe(true)
    const quitting = guard.ask()
    await new Promise((r) => setTimeout(r, 5))
    finish()
    expect(await quitting).toBe(true)
    expect(confirm).not.toHaveBeenCalled()
    expect(guard.mustAsk()).toBe(false)
  })

  it('also waits for the rekordbox write after the user confirms quitting a conversion', async () => {
    const finishWriting = vi.fn(async () => {})
    const guard = createQuitGuard({
      count: () => 1,
      writing: () => true,
      finishWriting,
      confirm: async () => true,
    })
    expect(await guard.ask()).toBe(true)
    expect(finishWriting).toHaveBeenCalledTimes(1)
  })

  // Writes queued after main checked for them would not be waited for, so new ones are
  // closed off before it looks.
  it('closes off new cue writes before waiting for the ones queued', async () => {
    const order: string[] = []
    const guard = createQuitGuard({
      count: () => 0,
      unsavedCues: () => 1,
      writing: () => {
        order.push('writing')
        return true
      },
      finishWriting: async () => {
        order.push('finish')
      },
      onConfirm: () => order.push('closed'),
      confirm: async () => true,
    })
    expect(await guard.ask()).toBe(true)
    expect(order[0]).toBe('closed')
    expect(order).toContain('finish')
  })

  it('keeps cue writes open when the user stays', async () => {
    const onConfirm = vi.fn()
    const guard = createQuitGuard({
      count: () => 0,
      unsavedCues: () => 1,
      onConfirm,
      confirm: async () => false,
    })
    expect(await guard.ask()).toBe(false)
    expect(onConfirm).not.toHaveBeenCalled()
  })

  // Declining must not touch the export.
  it('does not stop the export when the user stays', async () => {
    const settle = vi.fn(async () => {})
    const guard = createQuitGuard({
      count: () => 0,
      exporting: () => true,
      confirm: async () => false,
      settle,
    })
    expect(await guard.ask()).toBe(false)
    expect(settle).not.toHaveBeenCalled()
  })

  // Declining leaves the window open AND the guard armed: a second close has to ask
  // again, or "keep converting" would quietly become "quit next time".
  it('stays armed after the user declines', async () => {
    const confirm = vi.fn().mockResolvedValue(false)
    const guard = createQuitGuard({ count: () => 1, confirm })
    expect(await guard.ask()).toBe(false)
    expect(guard.mustAsk()).toBe(true)
    expect(await guard.ask()).toBe(false)
    expect(confirm).toHaveBeenCalledTimes(2)
  })

  // The close that raised the dialog was already prevented, so accepting can't un-prevent
  // it: the caller closes again, and that second close must fall straight through or the
  // window becomes impossible to close while ffmpeg is alive.
  it('lets the re-close through once the user confirms', async () => {
    const confirm = vi.fn().mockResolvedValue(true)
    const guard = createQuitGuard({ count: () => 1, confirm })
    expect(await guard.ask()).toBe(true)
    expect(guard.mustAsk()).toBe(false)
    expect(confirm).toHaveBeenCalledTimes(1)
  })

  // ⌘Q landing on the window while the X's dialog is already up must share that one
  // prompt rather than stacking a second dialog on top of it.
  it('raises a single dialog when close fires twice before the answer', async () => {
    let settle: (ok: boolean) => void = () => {}
    const confirm = vi.fn(() => new Promise<boolean>((r) => (settle = r)))
    const guard = createQuitGuard({ count: () => 1, confirm })
    const first = guard.ask()
    const second = guard.ask()
    settle(false)
    expect(await first).toBe(false)
    expect(await second).toBe(false)
    expect(confirm).toHaveBeenCalledTimes(1)
  })
})

describe('quitDialog', () => {
  const t = (key: string): string => (key === 'quitBusyDetail' ? '{n} running' : key)

  // The headline names the loudest loss: a running batch outweighs a USB stick being
  // written, which outweighs cues left unsaved in the editor.
  it('headlines the batch over the USB export over the unsaved cues', () => {
    expect(quitDialog(t, 2, true, 1, false, false).message).toBe('quitBusyMessage')
    expect(quitDialog(t, 0, true, 1, false, false).message).toBe('quitUsbMessage')
    expect(quitDialog(t, 0, false, 1, false, false).message).toBe('quitCuesMessage')
    expect(quitDialog(t, 0, false, 1, true, false).message).toBe('quitCuesMessage')
  })

  // Music and a recording go together, as when a record is heard while it is recorded.
  it('says a recording is going on, and that what it has is kept', () => {
    const dialog = quitDialog(t, 0, false, 0, true, true)
    expect(dialog.message).toBe('quitRecordingMessage')
    expect(dialog.detail).toBe('quitRecordingDetail')
    expect(dialog.buttons).toEqual(['quitBusyConfirm', 'quitRecordingCancel'])
    expect(quitDialog(t, 0, true, 1, false, true).message).toBe('quitUsbMessage')
    expect(quitDialog(t, 0, false, 1, false, true).message).toBe('quitRecordingMessage')
  })

  // With only music playing nothing is lost but the music, so the box says just that.
  it('says the music is playing when nothing else is at stake', () => {
    const dialog = quitDialog(t, 0, false, 0, true, false)
    expect(dialog.message).toBe('quitPlayingMessage')
    expect(dialog.detail).toBe('')
    expect(dialog.buttons).toEqual(['quitPlayingConfirm', 'quitPlayingCancel'])
    expect(dialog.cancelId).toBe(1)
  })

  // Every loss still at stake is listed, so a quit never hides that cues go too.
  it('lists every loss at stake, with the running count', () => {
    expect(quitDialog(t, 2, true, 1, false, false).detail).toBe(
      '2 running\n\nquitUsbDetail\n\nquitCuesDetail',
    )
    expect(quitDialog(t, 0, false, 3, false, false).detail).toBe('quitCuesDetail')
  })

  // With every cue saved there is nothing to lose there, so the dialog must not warn about it.
  it('leaves the cues out of the detail when none is unsaved', () => {
    expect(quitDialog(t, 2, false, 0, false, false).detail).toBe('2 running')
  })

  it('names the way to stay after what keeps the app busy', () => {
    expect(quitDialog(t, 2, true, 0, false, false).buttons).toEqual([
      'quitBusyConfirm',
      'quitBusyCancel',
    ])
    expect(quitDialog(t, 0, true, 0, false, false).buttons).toEqual([
      'quitBusyConfirm',
      'quitUsbCancel',
    ])
    expect(quitDialog(t, 0, false, 1, false, false).buttons).toEqual([
      'quitBusyConfirm',
      'quitCuesCancel',
    ])
  })

  // An absent-minded Return or Escape must keep the work, never throw away a batch.
  it('defaults to staying', () => {
    const dialog = quitDialog(t, 1, false, 0, false, false)
    expect(dialog.defaultId).toBe(1)
    expect(dialog.cancelId).toBe(1)
    expect(dialog.buttons[1]).toBe('quitBusyCancel')
  })
})
