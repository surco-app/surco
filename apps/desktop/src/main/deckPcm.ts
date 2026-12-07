import { spawn } from 'node:child_process'
import log from 'electron-log/main'
import { forcedInputArgs } from '../shared/inputFormat'
import { ffmpegPath } from './binaries'

const STDERR_KEPT = 2000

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
  // flushing: the pipe is cut so no late chunk is enqueued on a finished stream.
  let over = false
  const stop = () => {
    over = true
    child.stdout.destroy()
    child.kill()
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
      // Paused while the reader is behind: a whole track as floats is hundreds of MB, and
      // ffmpeg blocked on a full pipe is what keeps it out of memory twice.
      child.stdout.on('data', (chunk: Buffer) => {
        if (over) return
        controller.enqueue(chunk)
        if ((controller.desiredSize ?? 0) <= 0) child.stdout.pause()
      })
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
