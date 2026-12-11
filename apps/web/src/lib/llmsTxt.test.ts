import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { INDEXABLE_PATHS, SITE } from './sitemap'

const llms = readFileSync(fileURLToPath(new URL('../../public/llms.txt', import.meta.url)), 'utf8')
const siteLinks = [...llms.matchAll(/\]\((https:\/\/getsurco\.app[^)]*)\)/g)].map((m) => m[1])

// Assistants quote llms.txt as the product's own word. A renamed page left behind here
// would send them, and whoever asked them, to a 404.
describe('llms.txt', () => {
  it('links only to pages the site serves', () => {
    const served = INDEXABLE_PATHS.map((p) => `${SITE}${p}`)
    expect(siteLinks.length).toBeGreaterThan(0)
    expect(siteLinks.filter((url) => !served.includes(url))).toEqual([])
  })

  it('opens with the product name and a one-line summary, as the convention asks', () => {
    expect(llms).toMatch(/^# Surco\n\n> .+/)
  })
})
