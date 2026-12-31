// How long an undo waits for a program's answer before it gives up. Undos run one at a time, so one
// that waited for ever, as a read does while the window is offline, would hold every undo in the
// app. A read or a save takes well under a second as a rule, and longer than this a DJ takes ⌘Z
// for broken.
export const ANSWER_LIMIT_MS = 5000

// Only for what waits and never for what writes: the write would go on by itself, with the next
// undo writing over it. An answer that comes late finds nobody waiting. late gives what to go on
// with when the answer does not come; without it that is an error, whose message is empty for the
// DJ to be told the failure in the words of whoever asked.
export async function withinAnswerLimit<T>(answer: Promise<T>, late?: () => T): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const ranOut = new Promise<T>((resolve, reject) => {
    timer = setTimeout(() => {
      if (late) resolve(late())
      else reject(Object.assign(new Error(), { name: 'No answer in time' }))
    }, ANSWER_LIMIT_MS)
  })
  try {
    return await Promise.race([answer, ranOut])
  } finally {
    clearTimeout(timer)
  }
}
