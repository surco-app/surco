// The placeholder ids main gave a playlist that only existed in the rekordbox queue, before
// queued ops recorded real ids. Main no longer hands them out; the renderer still guards against
// them until its own branches go.
const PREFIX = 'queued:'

export const queuedPlaylistId = (opId: string): string => `${PREFIX}${opId}`

export const isQueuedId = (id: string): boolean => id.startsWith(PREFIX)
