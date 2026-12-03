import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { EMBEDDING_ASSETS, EMBEDDING_MODEL, EMBEDDING_TOTAL_MB } from './embeddingAssets'

const BASE_URL =
  'https://raw.githubusercontent.com/surco-app/surco-releases/771433eb017812af468b8794ceb91cfb78556224/'

describe('EMBEDDING_ASSETS', () => {
  it('pins the exact model and engine so a swapped or truncated download is rejected by size and hash', () => {
    expect(EMBEDDING_ASSETS.map(({ name, bytes, sha256 }) => ({ name, bytes, sha256 }))).toEqual([
      {
        name: 'yamnet.onnx',
        bytes: 16093417,
        sha256: '9405d78c29473acbba0f53f9eced551d5d80a7f6e588cc81178ac0628102853c',
      },
      {
        name: 'ort-wasm-simd-threaded.wasm',
        bytes: 14848852,
        sha256: '4b884c203b0fa48d057be3332c65513ff85aa3c5bddd6946acc0fab7ecda001d',
      },
    ])
  })

  // A branch head moves: replacing a file there would make every installed version fail the hash for good
  it('downloads from a pinned commit of surco-releases because the installer ships neither file', () => {
    for (const asset of EMBEDDING_ASSETS) expect(asset.url).toBe(BASE_URL + asset.name)
  })

  it('tells the user the download size rounded to whole megabytes', () => {
    expect(EMBEDDING_TOTAL_MB).toBe(31)
  })

  it('names the model so stored embeddings can be told apart if the model ever changes', () => {
    expect(EMBEDDING_MODEL).toBe('yamnet-v1')
  })
})

describe('onnxruntime-web dependency', () => {
  it('is pinned to 1.31.1 exactly because the downloaded .wasm only works with that version', () => {
    const pkg = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'))
    expect(pkg.dependencies['onnxruntime-web']).toBe('1.31.1')
  })
})
