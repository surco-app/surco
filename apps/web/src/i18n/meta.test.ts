import { describe, expect, it } from 'vitest'
import en from './locales/en.json'

// The English home is the page search engines now send every visitor whose language the
// site lacks. Google cuts titles past about 60 characters and descriptions past about 160,
// and a snippet that ends mid-list never reaches the words a DJ actually searched for.
describe('English home search snippet', () => {
  it('fits the title Google shows', () => {
    expect(en.meta.title.length).toBeLessThanOrEqual(60)
  })

  it('fits the description Google shows', () => {
    expect(en.meta.description.length).toBeLessThanOrEqual(160)
  })

  it('names the jobs people search for, not only the brand', () => {
    expect(en.meta.title).toMatch(/fake FLAC/i)
    expect(en.meta.title).toMatch(/tagger/i)
  })
})
