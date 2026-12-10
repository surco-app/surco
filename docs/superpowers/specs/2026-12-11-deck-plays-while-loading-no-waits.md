# A deck plays while its track is still loading, with no waits

## Why

Vicent, 10/12/2026: PLAY on a deck stays disabled 3-4 s after loading a track. Measured with a copy of his rekordbox (a 5:14 AIFF on the NAS): the deck's reads take ~10 ms; PLAY is enabled 1.78 s after the key because the whole track is read and decoded (`loadDeckPcm`) before `markReady`.

A first attempt (branch `play-mientras-carga`, kept for reference only) let a deck play from the decoded part and made any place not decoded yet wait silently until it was. That waiting state, combined with sync, the master hand-on and «Probar la mezcla», never converged after ten code reviews. Vicent chose (11/12/2026) **no waits**:

- PLAY, CUE and everything on the part already decoded work at once.
- While the track is still being read (a second or two), a hot cue, call, beat jump, loop or a click on the waveform that lands on a part not decoded yet does nothing.
- «Probar la mezcla» (tryMix) waits for both tracks fully decoded, exactly as it does today on main.

## Measured before designing

Chromium in this Electron shares an `AudioBuffer`'s channel data with an `AudioBufferSourceNode` already started: samples written after `start()` are heard. The decode runs about 180× real time from the NAS, so a playhead starting at the head of the track is never caught up in practice.

## Design

1. **`loadDeckPcm` hands out its buffer before it is full.** Only when the length is known and fits a deck (`seconds > 0`, within `MAX_VOICE_FRAMES`): an optional callback receives a live view of the same buffer (frames written so far, whether the decode is done). Room for a known length: the length plus 5 % plus 1 s (pages never written are not resident). The returned promise still resolves with the whole `DeckPcm` exactly as today, so an unknown length, a decode that grows past the room or one too long for memory (`TooLongForMemory`) behave as today. Reference: commit `faa5d239f` on `play-mientras-carga` (`FillingPcm`, `handOut`); take only what this design needs.
2. **The deck is ready once its first seconds are decoded** (`AHEAD_SEC`, 2 s, or the whole decode if shorter): `fetchVoice` builds the voice on the live view and marks the deck ready then.
3. **The voice follows the decode, and never waits.** `createDeckVoice` accepts the live view: its `duration` is the room while decoding and the decoded frames once done; the end marker is armed only once the decode is done (re-armed then if running); the key-lock stretch window reads the frames written so far as its length on each refill, so it never keeps unwritten samples (feed whole chunks on its grid). There is no hold, no waiting state, no resume: if a decode ever stalls behind a playing deck, the deck plays what the buffer holds (silence past the front) and the decode's progress is logged once with `window.api.logError`. Nothing in sync, the master hand-on or tries changes.
4. **The hook only sends a deck where it has audio.** While a deck's decode is not done, every move the DJ makes to a place (hot cue, call, beat jump, loop set or moved, seek or waveform click, PLAY/CUE from a place) is ignored when the place plus `AHEAD_SEC` is past the decoded front. The deck exposes how far it is decoded (ms) so the UI can show those controls as not available yet (hot cue pads beyond the front `aria-disabled`, as pads without a cue already are; a waveform click beyond the front ignored). Sync's own moves stay as they are (they only nudge a deck within half a beat of where it plays).
5. **Tries wait for the whole decode**: `tryMix` (both branches) runs exactly as main does, but its readiness is "whole decode done", not the early "ready". Nothing else in tries changes.
6. **A decode that outgrows the room after the voice was built** (the collection's length was short): when the decode ends, the hook replaces the deck's voice with one built the way today's paths build it (in memory from the whole `DeckPcm`, or `streamInstead` + element voice for `TooLongForMemory`), placed where the deck is and started if it was playing; the old voice and every reference to its buffer are dropped. A replacement that cannot be built is the app's fault, not the file's: logged and the deck lets go (no "file missing"). A decode that fails after the deck is ready (NAS gone) stops the deck and reports it as a failing streamed voice does; `DecodeLetGo` lets go silently.

## Tests

- `loadDeckPcm`: live view grows per chunk and reports done; nothing handed out for an unknown length; outgrown and too-long paths unchanged.
- `createDeckVoice`: plays from the decoded part at once; duration follows the decode; the end marker only after done; the stretch window never takes unwritten frames.
- Hook: PLAY ready before the decode ends; moves past the front are ignored while decoding and accepted once decoded; tries wait for the whole decode; outgrown replacement at the same place and play state; failures as above; no retained buffers after a replacement.
- UI: hot cue pads past the decoded front are disabled while decoding.
- Every existing test keeps passing; mutation-check every new guard.

## Measure after

`loadprobe.mjs` (copy of Vicent's rekordbox, built app): time from ⇧← to PLAY enabled for `Dynamics System`; before 1783 ms.
