const PREFIX = 'engine:'

export function engineContentId(trackId: number): string {
  return `${PREFIX}${trackId}`
}

export function isEngineContent(contentId: string): boolean {
  return contentId.startsWith(PREFIX)
}

export function engineTrackId(contentId: string): number | null {
  if (!isEngineContent(contentId)) return null
  const id = Number(contentId.slice(PREFIX.length))
  return Number.isInteger(id) && id > 0 ? id : null
}

const SMART_PREFIX = 'engine-smart:'

export function engineSmartListId(listUuid: string): string {
  return `${SMART_PREFIX}${listUuid}`
}

export function engineSmartListUuid(id: string): string | null {
  return id.startsWith(SMART_PREFIX) ? id.slice(SMART_PREFIX.length) : null
}
