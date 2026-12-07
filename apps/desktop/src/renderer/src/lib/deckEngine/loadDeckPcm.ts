import { deckPcmUrl } from '../../../../shared/media'

export interface DeckPcm {
  left: Float32Array
  right: Float32Array
  sampleRate: number
}

// Main sends interleaved stereo float32, little-endian like every machine Surco runs on.
const FRAME_BYTES = 8

// A ten minute track is about 200 MB as stereo floats. Main streams ffmpeg's output with no
// length to size the channels by, so each chunk is split into the two channels as it comes,
// and the interleaved whole is never held beside them. The pieces are joined one channel at a
// time, each let go once copied: the track is held about one and a half times at most, for
// that moment, where growing an array held it up to three times.
function channels() {
  const lefts: Float32Array[] = []
  const rights: Float32Array[] = []
  let frames = 0
  const join = (parts: Float32Array[]): Float32Array => {
    const out = new Float32Array(frames)
    let at = 0
    for (const part of parts.splice(0)) {
      out.set(part, at)
      at += part.length
    }
    return out
  }
  return {
    add(samples: Float32Array) {
      const n = samples.length / 2
      const left = new Float32Array(n)
      const right = new Float32Array(n)
      for (let i = 0; i < n; i++) {
        left[i] = samples[2 * i]
        right[i] = samples[2 * i + 1]
      }
      lefts.push(left)
      rights.push(right)
      frames += n
    },
    done: () => ({ left: join(lefts), right: join(rights) }),
  }
}

export async function loadDeckPcm(
  path: string,
  sampleRate: number,
  signal: AbortSignal,
): Promise<DeckPcm> {
  const res = await fetch(deckPcmUrl(path, sampleRate), { signal })
  if (!res.ok || !res.body) throw new Error(`deck decode of ${path} answered ${res.status}`)
  const reader = res.body.getReader()
  // Letting go of the reader is what tells main to stop ffmpeg.
  const cancel = (): void => {
    reader.cancel(signal.reason).catch(() => {})
  }
  signal.addEventListener('abort', cancel, { once: true })
  try {
    const split = channels()
    // A chunk ends wherever the network cut it, inside a float or between a frame's samples:
    // the unfinished frame waits for the next one.
    let carry = new Uint8Array(0)
    for (;;) {
      const { done, value } = await reader.read()
      signal.throwIfAborted()
      if (done) break
      let bytes = value
      if (carry.length) {
        bytes = new Uint8Array(carry.length + value.length)
        bytes.set(carry)
        bytes.set(value, carry.length)
      }
      const whole = bytes.length - (bytes.length % FRAME_BYTES)
      // A float view needs its bytes on a 4-byte boundary, which a chunk need not start on.
      const aligned = bytes.byteOffset % 4 === 0 ? bytes : bytes.slice(0, whole)
      split.add(new Float32Array(aligned.buffer, aligned.byteOffset, whole / 4))
      carry = bytes.slice(whole)
    }
    return { ...split.done(), sampleRate }
  } finally {
    signal.removeEventListener('abort', cancel)
  }
}
