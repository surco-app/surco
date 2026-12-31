import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { InferenceSession } from 'onnxruntime-web'

export const WINDOWS = 32
export const WINDOW_SAMPLES = 32000
const DIM = 1024

export function windowsOf(pcm: Float32Array): Float32Array {
  if (pcm.length < WINDOW_SAMPLES) {
    const padded = new Float32Array(WINDOW_SAMPLES)
    padded.set(pcm)
    return padded
  }
  const out = new Float32Array(WINDOWS * WINDOW_SAMPLES)
  for (let i = 0; i < WINDOWS; i++) {
    const start = Math.round((i * (pcm.length - WINDOW_SAMPLES)) / (WINDOWS - 1))
    out.set(pcm.subarray(start, start + WINDOW_SAMPLES), i * WINDOW_SAMPLES)
  }
  return out
}

export function meanRows(data: Float32Array, rows: number, cols: number): Float32Array {
  const mean = new Float32Array(cols)
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) mean[c] += data[r * cols + c]
  for (let c = 0; c < cols; c++) mean[c] /= rows
  return mean
}

const sessions = new Map<string, Promise<InferenceSession>>()

// onnxruntime-web is imported here and not at the top so a worker that never embeds, and an
// app with the feature off, never load it.
const openSession = async (assetsDir: string): Promise<InferenceSession> => {
  const ort = await import('onnxruntime-web')
  ort.env.wasm.numThreads = 1
  ort.env.wasm.wasmPaths = {
    wasm: pathToFileURL(join(assetsDir, 'ort-wasm-simd-threaded.wasm')).href,
  }
  return ort.InferenceSession.create(await readFile(join(assetsDir, 'yamnet.onnx')), {
    executionProviders: ['wasm'],
  })
}

export async function embedPcm(assetsDir: string, pcm: Float32Array): Promise<Float32Array> {
  let session = sessions.get(assetsDir)
  if (!session) {
    session = openSession(assetsDir)
    sessions.set(assetsDir, session)
    session.catch(() => sessions.delete(assetsDir))
  }
  const ort = await import('onnxruntime-web')
  const waveform = windowsOf(pcm)
  const out = (await (
    await session
  ).run({
    waveform: new ort.Tensor('float32', waveform, [waveform.length]),
  })) as Record<string, { data: Float32Array; dims: readonly number[] }>
  const { data, dims } = out.output_1
  return meanRows(data, dims[0], DIM)
}
