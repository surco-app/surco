# The decks' own audio engine: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The two decks of the player play their tracks from memory through an engine of Surco's own, so synced decks stay beat on beat with key lock on, with no added delay on PLAY.

**Architecture:** The main process decodes a deck's track to PCM with ffmpeg and streams it to the renderer. A `DeckVoice` holds it and offers the small surface `useMixDecks` uses of the media element today (position, rate, play, pause, ended, key lock), so the hook's rules and tests stay. Inside, a voice plays through a plain buffer source (key lock off, or tempo at 0 %) or through a Signalsmith Stretch worklet (key lock on), both counted on one clock taken from the audio context.

**Tech Stack:** Electron, React 19, TypeScript, Web Audio (AudioBufferSourceNode, AudioWorklet), `signalsmith-stretch` (MIT, WASM), ffmpeg-static, Vitest/jsdom.

**Spec:** `docs/superpowers/specs/2026-12-07-motor-de-audio-decks-design.md`

## Global Constraints

- Only the two decks of the player change. The editor's player, the list's audition and every other sound stay on the media element.
- No visible change except the deck's loading state lasting until its track is decoded, and ♪ dimmed (never hidden) for a track over the memory budget.
- Synced decks: every pair of kicks within 2 ms. First sound after PLAY no later than 5 ms over the machine's own output delay. A hot cue, a beat jump and a loop within one sample of their target. Sound within 1 ms of where the waveform draws it for MP3, AAC/M4A, FLAC, WAV and AIFF.
- Memory: at most 250 MB per deck for a 10 minute track. Load: at most 2 s for a 7 minute MP3, never blocking the window.
- Key lock off, or tempo at exactly 0 %, plays the plain voice: no processing.
- Zero React renders per playhead frame.
- Tests first, seen red; by exported functions and data-testid, never CSS classes. Comments say why, never what. Code left unused is deleted.
- Tests and tools never touch a real DJ library, the home directory or ~/Library. Synthetic fixtures and OS temp dirs only. Never launch the app in a way that takes focus.
- Any existing assertion that must change or go is reported with what the app stops doing, before the commit.
- Checks, from `apps/desktop`: `node ../../node_modules/vitest/vitest.mjs run <file>`; `../../node_modules/.bin/tsc -p tsconfig.web.json --noEmit` and the same for `tsconfig.node.json` and `tsconfig.scenarios.json`; `../../node_modules/.bin/biome lint src scripts`; the full suite only under `lockf /tmp/surco-heavy.lock sh -c 'caffeinate -dims node ../../node_modules/vitest/vitest.mjs run > <log> 2>&1; echo exit $?'`.
- Commits: exact paths, title only, no body, no co-author, never `--no-verify`, never `git commit -a`.

## Review Focus

1. A deck unloaded or reloaded while its decode is still streaming: the old PCM must be dropped and never land on the new track (test in Task 4).
2. The context suspended and resumed (the app sleeps its mixer when nothing plays): a playing voice's position must not jump by the time spent asleep (test in Task 3).
3. A file whose sample rate differs from the context's (48 kHz file, 44.1 kHz context) and a mono file: same position, same pitch, both channels fed (tests in Tasks 2 and 3).
4. Tempo moved while a voice is paused, then PLAY: it starts at the new rate from the same position (test in Task 3).
5. A track shorter than the stretcher's block, and PLAY within one block of the end: it ends and fires `onended` once, never loops or hangs (test in Task 3).

---

### Task 1: The stretcher loads inside Surco

Signalsmith's package builds its worklet from a blob URL, and the packaged app's policy allows scripts from `'self'` only (`src/main/index.ts` ~2977, `src/renderer/index.html`). This task makes it load from the app's own origin and proves it in the built app before anything depends on it.

**Files:**
- Modify: `apps/desktop/package.json` (dependency `signalsmith-stretch`, exact version pinned)
- Create: `apps/desktop/src/renderer/src/lib/deckEngine/stretch.ts`
- Test: `apps/desktop/src/renderer/src/lib/deckEngine/stretch.test.ts`
- Create: `apps/desktop/scripts/check-stretch-loads.mjs`

**Interfaces:**
- Produces:
  ```ts
  export interface Stretch {
    readonly node: AudioNode
    addBuffers(channels: Float32Array[]): Promise<number>
    dropBuffers(toSeconds?: number): Promise<unknown>
    schedule(change: { output?: number; active?: boolean; input?: number; rate?: number; semitones?: number; loopStart?: number; loopEnd?: number }): void
    stop(when?: number): void
    dispose(): void
  }
  export function createStretch(ctx: AudioContext): Promise<Stretch>
  ```

- [ ] **Step 1: failing test.** `createStretch` resolves a `Stretch` whose `schedule`, `addBuffers` and `stop` forward to the node the package factory returned (factory mocked), and `dispose` disconnects it and drops its buffers.
- [ ] **Step 2:** run it, expect «createStretch is not a function».
- [ ] **Step 3:** implement. The worklet and WASM must be served from the app's own origin in dev and packaged builds (electron-vite asset import or a copied static file), with no change that loosens `script-src`. If the package cannot do that as published, vendor its one file under `src/renderer/src/lib/deckEngine/vendor/` with its licence header and say so.
- [ ] **Step 4:** `scripts/check-stretch-loads.mjs`: builds the renderer, opens the built page in a hidden Electron window (`show: false`, `app.dock?.hide()`), with the packaged policy header applied, creates a stretch, feeds one second of a 1 kHz sine, and exits 0 only if output RMS is over 0.1 and the console holds no CSP error. Run it under the lock; expected output `stretch ok`.
- [ ] **Step 5:** commit.

### Task 2: A deck's track as PCM on the program's timeline

**Files:**
- Create: `apps/desktop/src/main/deckPcm.ts`, `apps/desktop/src/main/deckPcm.test.ts`
- Modify: `apps/desktop/src/main/index.ts` (route in the `surco://` handler), `apps/desktop/src/shared/media.ts`, both content security policies (`connect-src` gains `surco:`)
- Modify: `apps/desktop/src/main/cueSource.ts` and each program's cue source (new `deckLead`), `apps/desktop/src/main/cuesIpc.ts`, the preload and `src/shared` API types
- Test: `apps/desktop/src/shared/media.test.ts`, each cue source's test

**Interfaces:**
- Produces:
  ```ts
  // shared/media.ts
  export function deckPcmUrl(path: string, sampleRate: number): string // surco://media/<path>?pcm=<rate>
  // main/deckPcm.ts: ffmpeg → interleaved stereo f32le at `sampleRate`, as a web ReadableStream
  export function deckPcmStream(file: string, sampleRate: number, signal: AbortSignal): ReadableStream<Uint8Array>
  // every CueSource: ms to add to a position in the ffmpeg-decoded audio to get the program's ms
  deckLead(contentId: string): Promise<number>
  // renderer API
  window.api.cues.deckLead(contentId: string): Promise<number>
  ```
- `deckLead` is, for each program, the shift its waveform already uses against the program's timeline (rekordbox: `rekordboxShiftOfFile`; the others: what their `wave.startMs` is built from). It replaces `auditionLead` for the decks only; `auditionLead` stays for the other players.

- [ ] **Step 1: failing tests.**
  - `deckPcmStream` of a generated 1 s, 48 kHz mono WAV asked at 44 100 yields 44 100 × 2 × 4 bytes (±one frame), both channels equal.
  - A click at sample 22 050 of a generated 44.1 kHz WAV comes out with its peak at frame 22 050 (±1). The same for the MP3, M4A, FLAC and AIFF encodings of that file made in the test with ffmpeg, after adding that file's `deckLead` in frames (this is the spec's «within 1 ms» for every format; if any format misses, stop and report the measured offset instead of adjusting a constant by eye).
  - Aborting the signal kills the ffmpeg child (no process left).
  - `deckPcmUrl` round-trips a path with spaces, accents, `?` and a Windows drive letter, and the handler refuses a path that was not granted, as it does for audio.
- [ ] **Step 2:** run, red.
- [ ] **Step 3:** implement. ffmpeg args decided here: `-i <file> -vn -map 0:a:0 -ac 2 -ar <rate> -f f32le -`. No temp file. The handler streams with `Content-Type: application/octet-stream`.
- [ ] **Step 4:** green; tsc for node and web.
- [ ] **Step 5:** commit.

### Task 3: The deck voice

**Files:**
- Create: `apps/desktop/src/renderer/src/lib/deckEngine/deckClock.ts`, `deckClock.test.ts`
- Create: `apps/desktop/src/renderer/src/lib/deckEngine/deckVoice.ts`, `deckVoice.test.ts`

**Interfaces:**
- Consumes: `createStretch` (Task 1).
- Produces:
  ```ts
  // deckClock.ts: pure
  export interface Clock { pos: number; at: number; rate: number; running: boolean } // pos in track seconds, at in context seconds
  export const positionAt = (c: Clock, now: number, duration: number): number
  export const moved = (c: Clock, now: number, change: Partial<Pick<Clock, 'pos' | 'rate' | 'running'>>): Clock
  export const voiceKind = (keyLock: boolean, rate: number): 'plain' | 'locked'

  // deckVoice.ts: the surface useMixDecks uses of HTMLAudioElement, and no more
  export interface DeckVoice {
    currentTime: number            // get: positionAt(clock, ctx.currentTime); set: jump
    playbackRate: number
    preservesPitch: boolean
    readonly paused: boolean
    readonly duration: number
    onended: (() => void) | null
    play(): Promise<void>
    pause(): void
    setLoop(loop: { start: number; end: number } | null): void
    readonly output: AudioNode     // what the channel strip connects, in place of a MediaElementSource
    dispose(): void
  }
  export function createDeckVoice(ctx: AudioContext, pcm: { left: Float32Array; right: Float32Array; sampleRate: number }): Promise<DeckVoice>
  ```

- [ ] **Step 1: failing tests for the clock.** `positionAt` of `{pos: 10, at: 100, rate: 1.03, running: true}` at 102 is 12.06; paused it is 10; it never passes `duration`. `moved` with a new rate at 102 gives `{pos: 12.06, at: 102, rate: <new>}` so position is continuous across a tempo change (also over a ramp of 20 changes: summed error under 1e-9). `voiceKind(false, 1.03)`, `voiceKind(true, 1)` are `'plain'`; `voiceKind(true, 1.03)` is `'locked'`.
- [ ] **Step 2:** red, implement, green, commit (one commit for the clock).
- [ ] **Step 3: failing tests for the voice,** on a fake context (settable `currentTime`, recording buffer sources) and a fake `Stretch`:
  - PLAY with key lock off starts one buffer source at `(ctx.currentTime, position)` with `playbackRate.value` equal to the rate; the stretch is not scheduled.
  - PLAY with key lock on and rate 1.03 schedules the stretch `{output: now, active: true, input: position, rate: 1.03}` and starts no buffer source.
  - Setting `preservesPitch` or crossing rate 1 while playing swaps voices at the same position with a crossfade (`CROSSFADE_SEC`, decided here: 0.02) and `currentTime` read just before and after differs by no more than the time elapsed.
  - Setting `currentTime` while playing restarts the active voice at that position at once; while paused it only moves the clock.
  - `setLoop({start, end})`: plain voice sets `loop`, `loopStart`, `loopEnd` on the source; locked voice schedules `loopStart`/`loopEnd`; `currentTime` wraps inside the loop; `setLoop(null)` plays on past the end.
  - Review Focus 2, 4, 5: the context's clock held still for 30 s (suspended) and resumed leaves `currentTime` unchanged; rate set while paused then PLAY starts at the new rate from the same position; a 50 ms buffer, and PLAY 10 ms before the end, fire `onended` exactly once and leave `paused` true.
  - The locked voice is fed a window around the playhead (`WINDOW_SEC`, decided here: 30 ahead, 5 behind) with `addBuffers`/`dropBuffers` as the position moves, never the whole track twice (assert the seconds held never exceed 40 for a 600 s track played and jumped across).
  - `dispose` stops and disconnects both voices.
- [ ] **Step 4:** red.
- [ ] **Step 5:** implement `createDeckVoice`.
- [ ] **Step 6:** green; tsc web; lint.
- [ ] **Step 7:** commit.

### Task 4: The decks play through the voice

**Files:**
- Create: `apps/desktop/src/renderer/src/lib/deckEngine/loadDeckPcm.ts`, `loadDeckPcm.test.ts`
- Modify: `apps/desktop/src/renderer/src/hooks/useMixDecks.ts`, `hooks/useMixDecks.test.tsx`
- Modify: `apps/desktop/src/renderer/src/test/api.ts`, `apps/desktop/src/scenarios/harness.tsx` (the `deckLead` fake)

**Interfaces:**
- Consumes: `deckPcmUrl`, `window.api.cues.deckLead` (Task 2); `createDeckVoice` (Task 3).
- Produces:
  ```ts
  export function loadDeckPcm(path: string, sampleRate: number, signal: AbortSignal): Promise<{ left: Float32Array; right: Float32Array; sampleRate: number }>
  // useMixDecks: Deck.el becomes Deck.voice: DeckVoice | null; Strip.source becomes the voice's output node
  ```

- [ ] **Step 1: failing tests.**
  - `loadDeckPcm` de-interleaves a streamed body delivered in chunks that split a frame, and rejects with `AbortError` when the signal fires mid-stream (reader cancelled).
  - In `useMixDecks.test.tsx`, replace `FakeAudio` by a `FakeVoice` with the same members and mock `createDeckVoice` / `loadDeckPcm` to hand it back. Every existing test must pass unchanged in its assertions, except those that assert element-only facts (`crossOrigin`, `src`, `load`, `removeAttribute`): list each, with what it protected and what protects it now.
  - New: a deck is not `loaded` until its PCM has arrived; PLAY pressed before that starts it when it arrives (the existing queue).
  - Review Focus 1: track X loading on A, then track Y loaded on A before X's PCM resolves: X's signal is aborted, X's voice is never created, the deck holds Y.
  - Leaving the player (`close`) aborts every pending load and disposes every voice.
  - `positionOf` adds `deckLead`, not `auditionLead`.
- [ ] **Step 2:** red.
- [ ] **Step 3:** implement. The hook keeps every rule it has; only where it made and held an element does it change. The audition holds, the wake and sleep of the context and the master hand-over on `onended` stay as they are.
- [ ] **Step 4:** green for the hook, `MixDecks.test.tsx` and `App.test.tsx`; tsc ×3; lint.
- [ ] **Step 5:** commit.

### Task 5: Loops and jumps on the engine

**Files:**
- Modify: `apps/desktop/src/renderer/src/hooks/useMixDecks.ts`, `hooks/useMixDecks.test.tsx`

**Interfaces:**
- Consumes: `DeckVoice.setLoop`, `DeckVoice.currentTime`.

- [ ] **Step 1: failing tests.** Turning a loop on calls `voice.setLoop` with the loop's bounds in track seconds (program ms minus the lead); turning it off, leaving it by a jump, or CUE calls `setLoop(null)`. The frame loop no longer moves a looping deck back (no write to `currentTime` over 100 frames inside a loop). The synced follower's anchor still moves back whole beats when its loop goes round (the existing test «keeps a synced deck in its loop» keeps passing).
- [ ] **Step 2:** red, implement (delete `goRound`'s jump and what only it used), green.
- [ ] **Step 3:** commit.

### Task 6: A track too long for memory

**Files:**
- Create: `apps/desktop/src/renderer/src/lib/deckEngine/elementVoice.ts`, `elementVoice.test.ts`
- Modify: `hooks/useMixDecks.ts` + test, `components/MixDecks.tsx` + test

**Interfaces:**
- Produces:
  ```ts
  export const MAX_VOICE_SEC = 660 // 11 min: 233 MB of stereo float at 44.1 kHz, 253 MB at 48 kHz; confirmed or moved by the measurement of Task 7
  export function createElementVoice(ctx: AudioContext, url: string): DeckVoice // the old path behind the same surface; preservesPitch held false
  // MixDeckControls gains: keyLockAvailable: boolean
  ```

- [ ] **Step 1: failing tests.** A track whose `durationMs` exceeds `MAX_VOICE_SEC` gets an element voice and never asks for PCM; its `keyLockAvailable` is false; the ♪ button (`data-testid` already in MixDecks) is `aria-disabled`, dimmed by the existing disabled look, keeps its place and size, and a press does nothing. A shorter track is unaffected.
- [ ] **Step 2:** red, implement, green, commit.

### Task 7: Measured in the built app

**Files:**
- Create: `apps/desktop/.claude/skills/run-desktop/worst-case/measure-decks.mjs` and its click fixtures (generated by the script into the OS temp dir; a Traktor fixture collection with two click tracks at 120 and 124 BPM and exact grids, built the way `shoot-player.mjs` builds its own)
- Modify: `docs/superpowers/specs/2026-12-07-motor-de-audio-decks-design.md` (a «Measured» section with the table)

- [ ] **Step 1:** the script builds the app, drives the player with the existing harness (never focused: same `quiet` launch as `shoot-player.mjs`), loads the two click tracks, turns SYNC on, and records the mixer's output in the page through a recorder attached from the script (no hook left in product code). For ♪ on and off and tempo 0 %, +1.9 %, +3.4 %, −4 % it reports: offset between the decks' kicks (mean, max) over 20 s; delay from PLAY to first sound minus the context's output latency; landing error of a hot cue, a 4-beat jump and a 4-beat loop over 16 rounds; memory of the renderer with two 7 minute tracks loaded; decode time of a 7 minute MP3.
- [ ] **Step 2:** run it under the lock. Pass means every number inside Global Constraints. A miss is a finding to fix in the task that owns it, not a number to relax.
- [ ] **Step 3:** write the table into the spec; commit script and spec.

### Task 8: Clean up

- [ ] Delete what the decks no longer use (`auditionLead` only if no other player calls it: check; the element-only branches of `useMixDecks`), the tolerance comments that describe the element's clock noise where the code they explain is gone, and update `docs/superpowers/specs/2026-12-07-motor-de-audio-decks-design.md` «My calls» with what changed while building.
- [ ] Full suite under the lock, exit 0; `tsc --build`; lint; commit.
