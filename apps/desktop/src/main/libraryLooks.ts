const LOOK_MS = 1000
const SHORT_LOOK_MS = 100

// When the disks are looked at again for the libraries on them, off the main thread. ask looks
// at every disk and fails when one does not answer within ms.
export function createLibraryLooks(deps: {
  ask: (ms?: number) => Promise<unknown>
  forget: () => void
}) {
  let silent = false
  const look = async (ms?: number): Promise<boolean> => {
    silent = await deps.ask(ms).then(
      () => false,
      () => true,
    )
    return !silent
  }
  return {
    // Before any library write. A disk that just stayed silent is not waited for as long again:
    // the others answer within the short look, and its answer still counts when it arrives.
    again: async (): Promise<void> => {
      await look(silent ? SHORT_LOOK_MS : LOOK_MS)
    },
    // Before deciding that no library needs a file: every disk is given time to wake, once for
    // a whole run of files, and with one still silent nothing remembered counts, so the disk
    // itself is asked and waited for.
    beforeLettingGo: async (): Promise<void> => {
      if (!(await look(silent ? LOOK_MS : undefined))) deps.forget()
    },
  }
}
