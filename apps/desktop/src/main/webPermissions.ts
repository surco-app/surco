import type { Session } from 'electron'

// Electron grants a page every permission it asks for unless told otherwise. Surco's page uses
// two: the names of the audio outputs (asked as audio media) and playing through one of them.
// Both are checks. A request, such as opening the microphone, is never made, so all are refused.
export function limitWebPermissions(
  session: Pick<Session, 'setPermissionCheckHandler' | 'setPermissionRequestHandler'>,
): void {
  session.setPermissionCheckHandler((_contents, permission: string, _origin, details) =>
    permission === 'media' ? details.mediaType === 'audio' : permission === 'speaker-selection',
  )
  session.setPermissionRequestHandler((_contents, _permission, answer) => answer(false))
}
