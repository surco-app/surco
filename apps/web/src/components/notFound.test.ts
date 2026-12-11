import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import NotFound from './NotFound'

// A visitor who follows a dead link from a forum or an old search result was looking for
// Surco. The bare host 404 left them nowhere to go; this page has to lead back in.
describe('not found page', () => {
  const html = renderToStaticMarkup(createElement(NotFound))

  it('leads back to the English and Spanish homes', () => {
    expect(html).toContain('href="/en"')
    expect(html).toContain('href="/"')
  })

  it('points to the features, where most lost links were headed', () => {
    expect(html).toContain('href="/en/features"')
  })
})
