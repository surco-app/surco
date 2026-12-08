import { deckPcmUrl } from '../../../../shared/media'
import { MAX_VOICE_FRAMES } from './elementVoice'

export interface DeckPcm {
  // May be longer than the track: only the first `frames` were decoded.
  buffer: AudioBuffer
  frames: number
}

// Main sends interleaved stereo float32, little-endian like every machine Surco runs on.
const FRAME_BYTES = 8
// What one read takes from the stream: the buffer it lands in is the only one the reads use.
const READ_BYTES = 1 << 20
// A length from a DJ program or the collection is rounded, and an MP3's is an estimate.
const SLACK_SEC = 1

// A length nobody knew, or one the collection has wrong, past what a deck holds: the deck
// streams the track instead.
export class TooLongForMemory extends Error {}

// Main let go of the decode for a save landing over the file (see deckPcm.ts): the deck holds
// nothing of it and reads the file again on its next use. Not a file it could not read.
export class DecodeLetGo extends Error {}

// The voice plays the buffer the stream is written into: anything built beside it (chunks,
// split parts, joined channels, a copy for the voice) left the renderer holding a deck two and a
// half times over once freed. Sized from the length the deck already knows, room past what is
// decoded is pages never touched, which the system does not hold; a track of unknown length
// gets room for the longest the deck keeps in memory.
function storage(sampleRate: number, seconds: number) {
  const make = (length: number) => new AudioBuffer({ numberOfChannels: 2, length, sampleRate })
  let buffer = make(Math.ceil((seconds * sampleRate || MAX_VOICE_FRAMES) + SLACK_SEC * sampleRate))
  let left = buffer.getChannelData(0)
  let right = buffer.getChannelData(1)
  let frames = 0
  return {
    add(samples: Float32Array) {
      const n = samples.length / 2
      if (frames + n > MAX_VOICE_FRAMES)
        throw new TooLongForMemory(`over the ${MAX_VOICE_FRAMES} frames a deck holds`)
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
  const reader = res.body.getReader({ mode: 'byob' })
  // Letting go of the reader is what tells main to stop ffmpeg.
  const cancel = (): void => {
    reader.cancel(signal.reason).catch(() => {})
  }
  signal.addEventListener('abort', cancel, { once: true })
  try {
    const into = storage(sampleRate, seconds)
    // Each read fills the one buffer from its start, handed back by the stream. A read ends
    // wherever the network cut it, inside a float or between a frame's samples: the unfinished
    // frame is moved to the start and the next read lands after it.
    let bytes = new ArrayBuffer(READ_BYTES)
    let carry = 0
    for (;;) {
      const { done, value } = await reader.read(new Uint8Array(bytes, carry))
      signal.throwIfAborted()
      if (done || !value) break
      bytes = value.buffer
      const filled = carry + value.byteLength
      const whole = filled - (filled % FRAME_BYTES)
      into.add(new Float32Array(bytes, 0, whole / 4))
      new Uint8Array(bytes).copyWithin(0, whole, filled)
      carry = filled - whole
    }
    // No finished decode ends inside a frame: one that does was let go of.
    if (carry !== 0) throw new DecodeLetGo(`deck decode of ${path} let go of for a write`)
    return into.done()
  } catch (e) {
    cancel()
    throw e
  } finally {
    signal.removeEventListener('abort', cancel)
  }
}
