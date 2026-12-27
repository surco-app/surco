import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import sizes from './guideShots.json'

const DIR = resolve(__dirname, '../../public/guide')
const files = readdirSync(DIR).filter((f) => f.endsWith('.webp'))

// Width and height as a lossy webp's own header says them.
const sizeOf = (file: string) => {
  const bytes = readFileSync(resolve(DIR, file))
  expect(bytes.toString('latin1', 12, 16), file).toBe('VP8 ')
  return [bytes.readUInt16LE(26) & 0x3fff, bytes.readUInt16LE(28) & 0x3fff]
}

describe('the sizes the guide declares', () => {
  it('are the ones of the files, all of them', () => {
    expect(Object.keys(sizes).sort()).toEqual([...files].sort())
    for (const file of files)
      expect((sizes as Record<string, number[]>)[file], file).toEqual(sizeOf(file))
  })

  // Across languages a picture may repeat: a Discogs result has nothing to translate.
  it('belong to pictures that differ from one chapter to the next', () => {
    const chapters = new Map<string, string>()
    for (const file of files) {
      const [, , lang] = file.match(/^([a-z]+)-(.+)\.webp$/) ?? []
      const hash = createHash('sha1')
        .update(readFileSync(resolve(DIR, file)))
        .digest('hex')
      expect(chapters.get(`${lang} ${hash}`), file).toBeUndefined()
      chapters.set(`${lang} ${hash}`, file)
    }
  })
})
