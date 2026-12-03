// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { rowTextCut } from './rowTextCut'

function overflow(el: Element, scrollWidth: number, clientWidth: number): void {
  Object.defineProperty(el, 'scrollWidth', { value: scrollWidth, configurable: true })
  Object.defineProperty(el, 'clientWidth', { value: clientWidth, configurable: true })
}

function rowText(html: string): HTMLElement {
  const root = document.createElement('span')
  root.innerHTML = html
  return root
}

describe('rowTextCut', () => {
  it('reads a title Surco cut in the middle as cut, though it fits its box', () => {
    const root = rowText(
      '<span data-testid="track-title"><span data-testid="track-title-fit">Long…name</span></span><span data-testid="track-artist">B</span>',
    )
    expect(rowTextCut(root)).toBe(true)
  })

  it('reads an artist wider than its box as cut', () => {
    const root = rowText(
      '<span data-testid="track-title">A</span><span data-testid="track-artist">B</span>',
    )
    overflow(root.querySelector('[data-testid="track-artist"]') as Element, 300, 100)
    expect(rowTextCut(root)).toBe(true)
  })

  it('reads text that fits whole as not cut', () => {
    const root = rowText(
      '<span data-testid="track-title">A</span><span data-testid="track-artist">B</span>',
    )
    expect(rowTextCut(root)).toBe(false)
  })

  it('reads a missing row as not cut', () => {
    expect(rowTextCut(null)).toBe(false)
  })
})
