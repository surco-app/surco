const LOOK_MS = 1000
const SHORT_LOOK_MS = 100

// When the disks are looked at again for the libraries on them, off the main thread. ask looks
// at every disk and fails when one does not answer within ms.
export function createLibraryLooks(deps: {
  ask: (ms?: number) => Promise<unknown>
  forget: () => void
}) {
  let silent = false
  return {
    // Before any library write. A disk that just stayed silent is not waited for as long again:
    // the others answer within the short look, and its answer still counts when it arrives.
    again: (): Promise<void> =>
      deps.ask(silent ? SHORT_LOOK_MS : LOOK_MS).then(
        () => {
          silent = false
        },
        () => {
          silent = true
        },
      ),
    // Before deciding that no library needs a file: every disk is given time to wake, and with
    // one still silent nothing remembered counts, so the disk itself is asked and waited for.
    beforeLettingGo: (): Promise<void> =>
      deps.ask().then(
        () => {},
        () => deps.forget(),
      ),
  }
}
