// A playlist or row that only exists in a program's queue has no id of the program's own
// until the queue is written, so it is named by the op that makes it. The id is derived
// from the op id, which is stored with the op: it is the same on every read and the writer
// can map it to the real id the moment it creates the thing. Program ids never hold a colon.
const PREFIX = 'queued:'

export const queuedPlaylistId = (opId: string): string => `${PREFIX}${opId}`

export const isQueuedId = (id: string): boolean => id.startsWith(PREFIX)
