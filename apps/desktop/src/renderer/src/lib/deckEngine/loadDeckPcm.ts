import { deckPcmUrl } from '../../../../shared/media'
import { MAX_VOICE_SEC } from './elementVoice'

export interface DeckPcm {
  // May be longer than the track: only the first `frames` were decoded.
  buffer: AudioBuffer
  frames: number
}

// Main sends interleaved stereo float32, little-endian like every machine Surco runs on.
const FRAME_BYTES = 8
// A length from a DJ program or the collection is rounded, and an MP3's is an estimate.
const SLACK_SEC = 1

// The voice plays the buffer the stream is written into: anything built beside it (chunks,
// split parts, joined channels, a copy for the voice) left the renderer holding a deck two and a
// half times over once freed. Sized from the length the deck already knows, room past what is
// decoded is pages never touched, which the system does not hold; a track of unknown length
// gets room for the longest the deck keeps in memory.
function storage(sampleRate: number, seconds: number) {
  const make = (length: number) => new AudioBuffer({ numberOfChannels: 2, length, sampleRate })
  let buffer = make(Math.ceil((seconds || MAX_VOICE_SEC) * sampleRate + SLACK_SEC * sampleRate))
  let left = buffer.getChannelData(0)
  let right = buffer.getChannelData(1)
  let frames = 0
  return {
    add(samples: Float32Array) {
      const n = samples.length / 2
      // Longer than said: grown once to twice the room, the one copy a wrong length costs.
      if (frames + n > buffer.length) {
        const grown = make(Math.max(frames + n, buffer.length * 2))
        grown.getChannelData(0).set(left.subarray(0, frames))
        grown.getChannelData(1).set(right.subarray(0, frames))
        buffer = grown
        left = buffer.getChannelData(0)
        right = buffer.getChannelData(1)
      }
      for (let i = 0; i < n; i++) {
        left[frames + i] = samples[2 * i]
        right[frames + i] = samples[2 * i + 1]
      }
      frames += n
    },
    done: (): DeckPcm => ({ buffer, frames }),
  }
}

export async function loadDeckPcm(
  path: string,
  sampleRate: number,
  signal: AbortSignal,
  seconds: number,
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
    const into = storage(sampleRate, seconds)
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
      into.add(new Float32Array(aligned.buffer, aligned.byteOffset, whole / 4))
      carry = bytes.slice(whole)
    }
    return into.done()
  } finally {
    signal.removeEventListener('abort', cancel)
  }
}
