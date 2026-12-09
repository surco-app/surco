import { spawn } from 'node:child_process'
import log from 'electron-log/main'
import { forcedInputArgs } from '../shared/inputFormat'
import { ffmpegPath } from './binaries'
import { trackMediaDecode } from './mediaStreams'

const STDERR_KEPT = 2000
// Interleaved stereo float32: every decode that finishes ends on a whole frame.
const FRAME_BYTES = 8

// The decks play ffmpeg's decode because the waveform is drawn from ffmpeg's decode too:
// each program's shift onto its timeline (deckLead) is the one the waveform already uses, so
// sound and picture share one clock. The MP3 demuxer is pinned exactly as the waveform's
// decode pins it, or a file whose probe guesses wrong would decode differently here.
export function deckPcmStream(
  file: string,
  sampleRate: number,
  signal: AbortSignal,
): ReadableStream<Uint8Array> {
  const child = spawn(
    ffmpegPath,
    [
      '-hide_banner',
      '-loglevel',
      'error',
      ...forcedInputArgs(file),
      '-i',
      file,
      '-vn',
      '-map',
      '0:a:0',
      '-ac',
      '2',
      '-ar',
      String(sampleRate),
      '-f',
      'f32le',
      '-',
    ],
    { stdio: ['ignore', 'pipe', 'pipe'] },
  )
  // Once the reader is gone the stream can take nothing more, and ffmpeg may still be
  // flushing: the pipe is cut so no late chunk is enqueued on a finished stream. The kill is
  // one ffmpeg cannot catch: a SIGTERM only sets its quit flag, and on Linux an ffmpeg waiting
  // on a stalled file goes back to waiting, with a save over the track waiting on it. It
  // writes nothing but this pipe, so there is nothing for it to clean up.
  let over = false
  const stop = () => {
    over = true
    child.stdout.destroy()
    child.kill('SIGKILL')
  }
  return new ReadableStream<Uint8Array>({
    start(controller) {
      const fail = (err: unknown) => {
        if (over) return
        stop()
        controller.error(err)
      }
      signal.addEventListener('abort', () => fail(signal.reason), { once: true })
      if (signal.aborted) fail(signal.reason)
      let sent = 0
      // Paused while the reader is behind: a whole track as floats is hundreds of MB, and
      // ffmpeg blocked on a full pipe is what keeps it out of memory twice.
      child.stdout.on('data', (chunk: Buffer) => {
        if (over) return
        controller.enqueue(chunk)
        sent += chunk.length
        if ((controller.desiredSize ?? 0) <= 0) child.stdout.pause()
      })
      // A save landing over the track releases it before each rename attempt: ffmpeg is ended,
      // and the release waits for it to be gone. The stream closes inside a frame, which no
      // finished decode does, so the deck takes it for let go of and decodes the file again on
      // its next use, as a deck the DJ's own save let go of does, instead of a file it could not
      // read. An ffmpeg that never started holds nothing, and a release must never wait on it.
      const gone = new Promise<void>((resolve) => {
        child.once('close', () => resolve())
        child.once('error', () => resolve())
      })
      const untrack = trackMediaDecode(file, () => {
        if (!over) {
          stop()
          if (sent % FRAME_BYTES === 0) controller.enqueue(new Uint8Array(FRAME_BYTES / 2))
          controller.close()
        }
        return gone
      })
      void gone.then(untrack)
      // A deck left silent must say why in the log: ffmpeg's own words, kept to their end,
      // where the reason is.
      let said = ''
      child.stderr.on('data', (chunk: Buffer) => {
        said = (said + chunk.toString()).slice(-STDERR_KEPT)
      })
      const broke = (reason: string) => {
        if (over) return
        log.warn(`media: deck decode of ${file} failed`, reason)
        fail(new Error(`deck decode of ${file} failed: ${reason}`))
      }
      child.on('error', (err) => broke(String(err)))
      child.on('close', (code) => {
        if (code === 0 && !over) {
          over = true
          controller.close()
        } else broke(said.trim() || `ffmpeg ended with code ${code}`)
      })
    },
    pull() {
      child.stdout.resume()
    },
    cancel() {
      stop()
    },
  })
}
