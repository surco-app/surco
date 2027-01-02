import type { WebContents } from 'electron'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { labelPageHtml, pickLabelPrinter } from './labelPrinter'

type Found = { deviceId: string; deviceName: string }[]

function setup() {
  const on = vi.fn()
  pickLabelPrinter({ on } as unknown as Pick<WebContents, 'on'>)
  const listener = on.mock.calls[0][1]
  return (devices: Found) => {
    const answer = vi.fn()
    const event = { preventDefault: vi.fn() }
    listener(event, devices, answer)
    // Without it Electron answers with the first device it sees.
    expect(event.preventDefault).toHaveBeenCalled()
    return answer
  }
}

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

describe('pickLabelPrinter', () => {
  it('takes any Niimbot and nothing else that is around', () => {
    const look = setup()
    const around = ['DDJ-200', 'LG webOS TV', 'iPhone'].map((deviceName, i) => ({
      deviceId: String(i),
      deviceName,
    }))
    expect(look(around)).not.toHaveBeenCalled()
    const answer = look([...around, { deviceId: '9', deviceName: 'D110_M-G527051281' }])
    expect(answer).toHaveBeenCalledExactlyOnceWith('9')
  })

  it('waits for the B1 among everything else that is around', () => {
    const look = setup()
    expect(look([{ deviceId: '1', deviceName: 'iPhone' }])).not.toHaveBeenCalled()
    const answer = look([
      { deviceId: '1', deviceName: 'iPhone' },
      { deviceId: '2', deviceName: 'B1-G123' },
    ])
    expect(answer).toHaveBeenCalledExactlyOnceWith('2')
  })

  it('gives up when the printer never shows, so the DJ is told instead of left waiting', () => {
    const look = setup()
    look([])
    vi.advanceTimersByTime(6_000)
    const answer = look([])
    vi.advanceTimersByTime(6_000)
    expect(answer).toHaveBeenCalledExactlyOnceWith('')
  })

  it('does not cut the next search short with the clock of the one before', () => {
    const look = setup()
    look([])
    vi.advanceTimersByTime(10_000)
    look([{ deviceId: '2', deviceName: 'B1-G123' }])
    const answer = look([])
    vi.advanceTimersByTime(10_000)
    expect(answer).not.toHaveBeenCalled()
  })
})

describe('labelPageHtml', () => {
  const PNG = 'data:image/png;base64,AAAA'

  it('makes the page the size of the label', () => {
    expect(labelPageHtml([PNG], { across: 62, along: 29 })).toContain('@page{size:62mm 29mm')
  })

  it('puts each label on a page of its own', () => {
    expect(labelPageHtml([PNG, PNG], { across: 62, along: 29 }).match(/<img/g)).toHaveLength(2)
    expect(() => labelPageHtml([], { across: 62, along: 29 })).toThrow()
  })

  it('takes only a picture and a size, so nothing else is written in the page', () => {
    expect(() => labelPageHtml([PNG, `${PNG}"><b>`], { across: 62, along: 29 })).toThrow()
    expect(() => labelPageHtml([PNG], { across: '62' as unknown as number, along: 29 })).toThrow()
  })
})
