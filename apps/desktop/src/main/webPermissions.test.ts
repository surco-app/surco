import type { Session } from 'electron'
import { describe, expect, it, vi } from 'vitest'
import { limitWebPermissions } from './webPermissions'

type Check = NonNullable<Parameters<Session['setPermissionCheckHandler']>[0]>
type Request = NonNullable<Parameters<Session['setPermissionRequestHandler']>[0]>

function setup() {
  const setPermissionCheckHandler = vi.fn<Session['setPermissionCheckHandler']>()
  const setPermissionRequestHandler = vi.fn<Session['setPermissionRequestHandler']>()
  limitWebPermissions({ setPermissionCheckHandler, setPermissionRequestHandler })
  const check = setPermissionCheckHandler.mock.calls[0][0] as Check
  const request = setPermissionRequestHandler.mock.calls[0][0] as Request
  const checks = (permission: Parameters<Check>[1], mediaType?: 'audio' | 'video') =>
    check(null, permission, 'file:///', { mediaType } as Parameters<Check>[3])
  const asks = (permission: Parameters<Request>[1]) => {
    const answer = vi.fn()
    request({} as Parameters<Request>[0], permission, answer, {} as Parameters<Request>[3])
    return answer.mock.calls[0][0]
  }
  return { checks, asks }
}

describe('limitWebPermissions', () => {
  // Without these two the output menus list a single device with no name.
  it('lets the page name the audio outputs and play through the one picked', () => {
    const { checks } = setup()
    expect(checks('media', 'audio')).toBe(true)
    expect(checks('speaker-selection' as Parameters<typeof checks>[0])).toBe(true)
  })

  it('lets the page name the fonts for the vinyl label', () => {
    const { checks, asks } = setup()
    expect(checks('local-fonts')).toBe(true)
    expect(asks('local-fonts')).toBe(true)
  })

  // Electron grants everything when nobody answers, the microphone and the location included.
  it('turns down what Surco never uses', () => {
    const { checks, asks } = setup()
    expect(checks('media', 'video')).toBe(false)
    expect(checks('geolocation')).toBe(false)
    expect(asks('media')).toBe(false)
    expect(asks('notifications')).toBe(false)
  })
})
