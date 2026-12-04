export interface EmbeddingAsset {
  name: string
  bytes: number
  sha256: string
  url: string
}

// A release would be picked up by electron-updater for beta users on the atom feed, so the assets sit on
// the similar-assets branch. The URL names the commit, not the branch: a file replaced on the branch
// would make every installed version fail the hash for good.
const BASE_URL =
  'https://raw.githubusercontent.com/surco-app/surco-releases/771433eb017812af468b8794ceb91cfb78556224/'

const asset = (name: string, bytes: number, sha256: string): EmbeddingAsset => ({
  name,
  bytes,
  sha256,
  url: BASE_URL + name,
})

// The .wasm must be the one shipped with onnxruntime-web 1.31.1 (pinned in package.json);
// another version of the package needs the new file committed to the similar-assets branch, that
// commit pinned in BASE_URL and a new hash here.
export const EMBEDDING_ASSETS: readonly EmbeddingAsset[] = [
  asset(
    'yamnet.onnx',
    16093417,
    '9405d78c29473acbba0f53f9eced551d5d80a7f6e588cc81178ac0628102853c',
  ),
  asset(
    'ort-wasm-simd-threaded.wasm',
    14848852,
    '4b884c203b0fa48d057be3332c65513ff85aa3c5bddd6946acc0fab7ecda001d',
  ),
]

export const EMBEDDING_TOTAL_BYTES = EMBEDDING_ASSETS.reduce((sum, { bytes }) => sum + bytes, 0)

export const EMBEDDING_TOTAL_MB = Math.round(EMBEDDING_TOTAL_BYTES / 1_000_000)

export const EMBEDDING_MODEL = 'yamnet-v1'
