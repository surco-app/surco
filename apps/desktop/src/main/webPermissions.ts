import type { Session } from 'electron'

// Without a microphone, a camera or a place: what the computer has, and only to name it.
const CHECKED = ['speaker-selection', 'local-fonts']

// Electron grants a page every permission it asks for unless told otherwise. Surco's page uses
// three: the names of the audio outputs (asked as audio media), playing through one of them and
// the fonts of the computer for the vinyl label. The first two are checks and the fonts ask as
// well. Any other request, such as opening the microphone, is never made, so it is refused.
export function limitWebPermissions(
  session: Pick<Session, 'setPermissionCheckHandler' | 'setPermissionRequestHandler'>,
): void {
  session.setPermissionCheckHandler((_contents, permission: string, _origin, details) =>
    permission === 'media' ? details.mediaType === 'audio' : CHECKED.includes(permission),
  )
  session.setPermissionRequestHandler((_contents, permission, answer) =>
    answer(permission === 'local-fonts'),
  )
}
