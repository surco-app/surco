import { describe, expect, it } from 'vitest'
import { dialogVerdict, quietLines } from './quiet-launch.mjs'

describe('dialogVerdict', () => {
  it('answers a notice with no buttons, since nothing waits on it and the run can go on', () => {
    expect(dialogVerdict('showMessageBox', { type: 'info', message: 'Up to date' })).toBe('answer')
  })

  it('answers a notice with a single OK button, which has only one possible answer', () => {
    expect(dialogVerdict('showMessageBoxSync', { message: 'Done', buttons: ['OK'] })).toBe('answer')
  })

  it('refuses a real question, because picking an answer for the script could quit a DJ program or overwrite a file', () => {
    expect(
      dialogVerdict('showMessageBox', { message: 'rekordbox is open', buttons: ['Later', 'Now'] }),
    ).toBe('refuse')
  })

  it('refuses open and save dialogs, which can only be answered by a person choosing a path', () => {
    expect(dialogVerdict('showOpenDialog', { title: 'Pick a folder' })).toBe('refuse')
    expect(dialogVerdict('showSaveDialogSync', {})).toBe('refuse')
  })
})

describe('quietLines', () => {
  it('passes on a quiet-launch line split across chunks whole, so the reason a run stopped is never cut', () => {
    const seen = []
    const push = quietLines((line) => seen.push(line))
    push('[quiet launch] native dialog ref')
    push('used: showMessageBox "rekordbox is open"\n')
    expect(seen).toEqual(['[quiet launch] native dialog refused: showMessageBox "rekordbox is open"'])
  })

  it('drops every other line, so Chromium noise on stderr stays out of the script output', () => {
    const seen = []
    const push = quietLines((line) => seen.push(line))
    push('[1203/131200.1:ERROR:gpu] noise\n[quiet launch] native dialog answered: showMessageBox "Up to date"\nmore noise\n')
    expect(seen).toEqual(['[quiet launch] native dialog answered: showMessageBox "Up to date"'])
  })

  it('waits for the end of a line before passing it on', () => {
    const seen = []
    const push = quietLines((line) => seen.push(line))
    push('[quiet launch] native dialog refused: showOpenDialog')
    expect(seen).toEqual([])
  })
})
