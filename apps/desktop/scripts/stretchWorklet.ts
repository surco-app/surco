import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import type { Plugin } from 'vite'
import { STRETCH_WORKLET_FILE } from '../src/shared/stretchWorklet.ts'

// The package exports no package.json: it is read beside the module it resolves to.
const { version } = JSON.parse(
  readFileSync(
    join(dirname(createRequire(import.meta.url).resolve('signalsmith-stretch')), 'package.json'),
    'utf8',
  ),
) as { version: string }

// The package only exposes this module as a blob URL it builds inside createNode, and
// the packaged policy (script-src 'self') refuses blob scripts. Running createNode
// against stubs makes it hand us the exact source it would have put in the blob.
export async function stretchWorkletSource(): Promise<string> {
  const pkg = 'signalsmith-stretch'
  const { default: createNode } = (await import(pkg)) as {
    default: (ctx: unknown) => Promise<unknown>
  }
  const g = globalThis as Record<string, unknown>
  const saved = { Blob: g.Blob, AudioWorkletNode: g.AudioWorkletNode, create: URL.createObjectURL }
  let source = ''
  g.AudioWorkletNode = class {
    constructor() {
      throw new Error('worklet not registered')
    }
  }
  g.Blob = class {
    constructor(parts: string[]) {
      source = parts.join('')
    }
  }
  URL.createObjectURL = () => 'blob:captured'
  const ctx = { audioWorklet: { addModule: () => new Promise(() => {}) } }
  try {
    void createNode(ctx)
    await new Promise((resolve) => setTimeout(resolve, 0))
  } finally {
    g.Blob = saved.Blob
    g.AudioWorkletNode = saved.AudioWorkletNode
    URL.createObjectURL = saved.create
  }
  if (!source) throw new Error('signalsmith-stretch did not build a worklet module')
  checkVersion(version)
  return `// signalsmith-stretch ${version}, MIT License (Signalsmith Audio), timing fixed by Surco\n${TIMED}\n${patchRelease(patchSchedule(patchRegister(source)))}`
}

// The processor below reads the library's own fields and wasm calls, as 1.3.2 has them.
export function checkVersion(found: string): void {
  if (found !== '1.3.2')
    throw new Error(
      `signalsmith-stretch ${found}: the key lock's timing was written against 1.3.2, check it again`,
    )
}

// The library's processor, with its timing taken over: the time map, the held buffers and the
// wasm stretcher are its own.
//
// - It looked the input up once per render quantum of 128 frames, but the stretcher analyses a
//   spectrum every 1323 frames (at 44.1 kHz), wherever that falls in the quantum: each spectrum
//   was taken where the quantum began and heard up to 127 frames later, a different amount for
//   every kick. Here the input is looked up for each spectrum at its own frame.
// - Told 512 frames ahead, it began the spectra of a start then, 60 ms short of what they need:
//   a start or a jump faded in over tens of milliseconds and its first kick came out late and
//   weak. Here the stretcher is started again at the start's frame, given first the spectra that
//   would have led up to it, so it sounds there as if it had been playing all along. The deck
//   fades its sound through zero at every start, which hides the cut.
// - A change that carries on from where it was (a sync bend, a loop set in place) is not a
//   start: the stretcher carries on.
// - A loop is read round, as the plain voice plays it, instead of jumping back once its end
//   came into view.
const TIMED = `const surcoTimed = (Processor) => {
	// Where a segment's input is at a time, read round its loop.
	let inputAt = (segment, time) => {
		let input = segment.input + (time - segment.output)*segment.rate;
		let length = segment.loopEnd - segment.loopStart;
		return length > 0 && input >= segment.loopEnd ? segment.loopStart + (input - segment.loopStart)%length : input;
	};
	let continues = (previous, segment) => previous.active && segment.active
		&& Math.abs(inputAt(previous, segment.output) - segment.input)*sampleRate < 1;
	return class extends Processor {
		process(inputList, outputList) {
			// Let go of by its deck: the audio thread may drop it, and its WASM instance with it.
			if (this.released) return false;
			let outputs = outputList[0];
			if (!this.wasmReady || !outputs?.length || outputs.length != this.channels) {
				this.primed = false;
				this.prepared = null;
				return super.process(inputList, outputList);
			}
			let wasm = this.wasmModule;
			let interval = wasm._intervalSamples();
			let length = outputs[0].length;
			let frame = Math.round(currentTime*sampleRate);
			this.prepare(frame + length);
			for (let done = 0; done < length;) {
				let now = frame + done;
				while (this.timeMap.length > 1 && this.timeMap[1].output*sampleRate <= now + 1e-6) this.timeMap.shift();
				// Judged against what was last played, not only across the shifts made here: a schedule
				// handled on the frame a jump is due moves the jump in itself.
				if (this.timeMap[0] !== this.playing) {
					if (!this.playing || !continues(this.playing, this.timeMap[0])) this.primed = false;
					this.playing = this.timeMap[0];
				}
				let count = length - done;
				if (this.timeMap.length > 1) count = Math.min(count, Math.ceil(this.timeMap[1].output*sampleRate - 1e-6) - now);
				if (!this.timeMap[0].active) {
					outputs.forEach(channel => channel.fill(0, done, done + count));
					this.primed = false;
					done += count;
					continue;
				}
				if (!this.primed) this.preroll(now);
				if (this.sinceHop >= interval) {
					this.seekAt(now);
					this.sinceHop = 0;
				}
				count = Math.min(count, interval - this.sinceHop);
				wasm._process(0, count);
				this.sinceHop += count;
				let memory = wasm.exports ? wasm.exports.memory.buffer : wasm.HEAP8.buffer;
				outputs.forEach((channel, c) => channel.set(new Float32Array(memory, this.buffersOut[c], count), done));
				done += count;
			}
			// As the library: only a playing stretcher tells its time.
			if (this.timeMap[0].active) {
				this.timeIntervalCounter -= length;
				if (this.timeIntervalCounter <= 0) {
					this.timeIntervalCounter = this.timeIntervalSamples;
					this.port.postMessage(['time', inputAt(this.timeMap[0], (frame + length)/sampleRate)]);
				}
			}
			return true;
		}

		// The stretcher's next spectrum is analysed at this frame: it hears whatever every spectrum
		// whose block reaches the frame was made of, so those are made first, from the input the
		// start's segment would have had then.
		preroll(frame) {
			let wasm = this.wasmModule;
			let interval = wasm._intervalSamples();
			let prepared = this.prepared;
			this.prepared = null;
			let left = prepared?.segment === this.timeMap[0] && prepared.at === frame ? prepared.left : this.fresh();
			for (let k = left; k > 0; --k) {
				this.seekAt(frame - k*interval);
				wasm._process(0, interval);
			}
			this.sinceHop = interval;
			this.primed = true;
		}

		// Those spectra cost about a millisecond of the audio thread, two decks started together
		// a third of a 256 frame callback. From silence there is no sound to keep going, so a start
		// told ahead has them made in the render quanta before it, one in each.
		prepare(next) {
			let start = this.timeMap[1];
			if (this.timeMap[0].active || !start?.active || start.output*sampleRate < next) return;
			let wasm = this.wasmModule;
			let at = Math.ceil(start.output*sampleRate - 1e-6);
			if (this.prepared?.segment !== start || this.prepared.at !== at) this.prepared = {segment: start, at, left: this.fresh()};
			if (this.prepared.left > 0) {
				this.seekAt(at - this.prepared.left*wasm._intervalSamples(), start);
				wasm._process(0, wasm._intervalSamples());
				this.prepared.left--;
			}
		}

		// Cleared of what it heard before, and how many spectra the next must hear first.
		fresh() {
			this.wasmModule._reset();
			return Math.ceil(this.wasmModule._blockSamples()/this.wasmModule._intervalSamples()) - 1;
		}

		// A spectrum analysed at this frame is heard an output latency later: it is given the input
		// the time map puts there, up to the input latency ahead, read round the loop.
		seekAt(frame, from = this.timeMap[0]) {
			let time = (frame + this.wasmModule._outputLatency())/sampleRate;
			let segment = from;
			for (let i = this.timeMap.indexOf(from) + 1; i < this.timeMap.length && this.timeMap[i].output <= time && continues(segment, this.timeMap[i]); ++i) {
				segment = this.timeMap[i];
			}
			let memory = this.wasmModule.exports ? this.wasmModule.exports.memory.buffer : this.wasmModule.HEAP8.buffer;
			let buffers = this.buffersIn.map(pointer => new Float32Array(memory, pointer, this.bufferLength));
			let loopStart = segment.loopStart*sampleRate;
			let loopEnd = segment.loopEnd*sampleRate;
			let looped = loopEnd > loopStart;
			let end = segment.input + (time - segment.output)*segment.rate + this.inputLatencySeconds;
			let at = end*sampleRate - this.bufferLength;
			if (looped && at >= loopEnd) at = loopStart + (at - loopStart)%(loopEnd - loopStart);
			for (let written = 0; written < this.bufferLength;) {
				let count = this.bufferLength - written;
				if (looped && at < loopEnd) count = Math.min(count, Math.max(1, Math.round(loopEnd - at)));
				this.readHeld(buffers, written, Math.round(at), count);
				written += count;
				at += count;
				if (looped && at >= loopEnd) at -= loopEnd - loopStart;
			}
			// The pitch a spectrum is made at is the one of the segment it is made for, set as the library
			// set it every block: a file at another rate than the context's is shifted back by it.
			this.wasmModule._setTransposeSemitones(segment.semitones, segment.tonalityHz/sampleRate);
			this.wasmModule._setFormantSemitones(segment.formantSemitones, segment.formantCompensation);
			this.wasmModule._setFormantBase(segment.formantBaseHz/sampleRate);
			this.wasmModule._seek(this.bufferLength, segment.rate);
		}

		// The held samples from \`sample\` on, silence where none is held.
		readHeld(buffers, written, sample, count) {
			buffers.forEach(buffer => buffer.fill(0, written, written + count));
			let start = this.audioBuffersStart;
			for (let held of this.audioBuffers) {
				let from = Math.max(sample, start);
				let to = Math.min(sample + count, start + held[0].length);
				if (from < to) buffers.forEach((buffer, c) => buffer.set(held[c%held.length].subarray(from - start, to - start), written + from - sample));
				start += held[0].length;
				if (start >= sample + count) break;
			}
		}
	};
};`

// A change was taken as replacing every change still to come, though the library's own notes say
// only those after it: sync moving a follower's tempo a few milliseconds after its start, before
// the start was due, removed the start, and the deck began at the tempo change, its first kick cut.
const POP = 'this.timeMap[this.timeMap.length - 1].output >= outputTime'
const POPPED =
  "this.timeMap[this.timeMap.length - 1].output >= ('output' in objIn ? objIn.output : outputTime)"

export function patchSchedule(source: string): string {
  const parts = source.split(POP)
  if (parts.length !== 2)
    throw new Error(
      `signalsmith-stretch: the schedule's replacement of later changes was found ${parts.length - 1} times, not once`,
    )
  return parts.join(POPPED)
}

// The library's process() always asks to be kept, so every stretcher made stayed alive in the
// mixer's context, its WASM instance with it, until the player was left. A method of its own, among
// the ones the node calls, has it ask no more and close its port.
const METHODS = 'dropBuffers: toSeconds => {'
const RELEASE = 'release: () => { this.released = true; this.port.close(); },'

export function patchRelease(source: string): string {
  const parts = source.split(METHODS)
  if (parts.length !== 2)
    throw new Error(
      `signalsmith-stretch: the worklet's methods were found ${parts.length - 1} times, not once`,
    )
  return parts.join(`${RELEASE}\n${METHODS}`)
}

const REGISTER = 'registerProcessor(audioNodeKey, WasmProcessor);'

// Exact text or nothing: a release that registers its processor otherwise fails the build instead
// of shipping without the timing.
export function patchRegister(source: string): string {
  const parts = source.split(REGISTER)
  if (parts.length !== 2)
    throw new Error(
      `signalsmith-stretch: the processor's registration was found ${parts.length - 1} times, not once`,
    )
  return parts.join('registerProcessor(audioNodeKey, surcoTimed(WasmProcessor));')
}

export function stretchWorklet(): Plugin {
  return {
    name: 'surco-stretch-worklet',
    configureServer(server) {
      server.middlewares.use(`/${STRETCH_WORKLET_FILE}`, async (_req, res) => {
        try {
          const source = await stretchWorkletSource()
          res.setHeader('Content-Type', 'text/javascript')
          res.end(source)
        } catch (error) {
          res.statusCode = 500
          res.end(String(error))
        }
      })
    },
    async generateBundle() {
      this.emitFile({
        type: 'asset',
        fileName: STRETCH_WORKLET_FILE,
        source: await stretchWorkletSource(),
      })
    },
  }
}
