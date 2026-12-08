# The decks' own audio engine

Decided with Vicent on 07/12/2026. Not built yet: this is the design to approve.

## Why

With SYNC on, the two decks of the player do not stay beat on beat. Vicent: «aunque tengas el sync, no coinciden y se escuchan descuadradas, no hemos conseguido aún que funcione perfecto». The same two tracks stay locked in rekordbox.

The cause was measured, not guessed. A click track played through the same Chromium media element the decks use, comparing when each click is heard with when the element's clock says it is due:

| Case | Each click moves by | Delay of the sound |
|---|---|---|
| Key lock off, any tempo | ±1.5 ms | 48 ms, fixed |
| Key lock on, tempo moved (today) | ±13 to ±15 ms | 29 to 39 ms, wandering |
| Tracks in memory, own key lock | ±1 ms | 50 ms, fixed |

Chromium's key lock moves every hit by up to 30 ms on its own, differently on each deck, and its clock does not show it, so sync cannot correct it. Vicent confirmed by ear: «quitando ♪ va muchísimo mejor».

A key lock of our own fed by the media element was measured too (±1.3 ms) and rejected: it has to wait for the audio it needs ahead, 120 ms of delay on PLAY and CUE. Vicent: «120 ms es una barbaridad». rekordbox, djay and Traktor have no such delay because they hold the whole track decoded in memory and read ahead of the playhead. Measured the same way with two click tracks at 120 and 124 BPM held in memory: no added delay on PLAY (2 ms over the machine's own 48), and the two decks within ±0.25 ms of each other with nothing correcting them.

Vicent on the bar for this work: «no quiero dejar nada flojo, tenemos que salir con un producto potente».

## Goals

1. Two synced decks stay beat on beat, key lock on or off, at any tempo in range: the kicks of a click test within 2 ms of each other, for as long as they play.
2. Key lock adds no delay the DJ can feel: PLAY, CUE and a hot cue sound as soon with ♪ on as with it off.
3. Jumps, hot cues and loops land on the sample they aim at.
4. What is drawn and what is heard are the same place: the waveform, the grid and the cues under the playhead match the sound for every format Surco plays.
5. Nothing the player does today is lost: every control, shortcut and behaviour of the decks keeps working, and the existing tests of the decks keep their meaning.

## Non-goals

- No change to the editor's player, the list's audition or any other sound in Surco: only the two decks of the player.
- No new controls and no visible change, except the deck's loading state lasting until its track is decoded.
- No scratching, no slip mode, no effects.
- No change to how grids, cues or waveforms are read or stored. No cache namespace bump.

## Anti-goals

- A key lock that sounds worse than today's on real music. Timing bought with smeared kicks is a loss.
- A deck that takes the whole app's memory, or a load that blocks the window.
- Two engines kept alive side by side for ordinary tracks. The media element stays in the decks only for a track too long to hold in memory (see My calls).
- Sound from a deck after the player is left (the standing rule: leaving the player unmounts it).

## How it works

**The track in memory.** Loading a track on a deck decodes it whole to PCM, off the main thread, and the deck is ready when the decode ends. Until then it shows as loading, as it does today while its file opens; PLAY pressed meanwhile starts it when ready, as today.

**Two voices per deck, one position.**
- *Plain*: the decoded buffer played by the Web Audio buffer source, with the tempo as its playback rate. No processing at all: bit for bit the file, at the speed asked. Used whenever key lock is off, and whenever the tempo is exactly 0 % (nothing to correct).
- *Locked*: the same buffer through a time stretcher that changes the tempo and keeps the key, reading ahead of the playhead so its own latency is hidden. Used when key lock is on and the tempo is not 0 %.
- Switching between them (♪ pressed, or the tempo crossing 0 %) happens at the same position with a short crossfade, with no jump in the beat.

**One clock.** A deck's position is counted from the audio context's clock and the rates it has played at since it last started or jumped, not read back from an element. Both decks count on the same clock, so two decks at matched tempo cannot drift, and SYNC becomes: set the follower's rate, start or move it at a time on that clock.

**SYNC.** The rules decided so far stay: the follower's tempo follows the master's, beat for beat, half or double; the decks are held beat on beat by their grids, also where a grid wanders; a nudge or quantize off leaves the decks as the DJ put them; a cue jump with sync and quantize lands at the other deck's place in the beat. The correction loop that bends the follower stays only for what can still move the decks apart (a wandering grid, the DJ's nudge released), and no longer has a clock's noise to fight.

**Loops and jumps.** A loop goes round on the engine, on the sample, not on a frame of the screen. A jump is a new start at a time on the clock.

**Decoding and the timeline.** The decoder must be one whose offset to the program's timeline (where rekordbox, Traktor and the others say beat one is) is known and already tested in Surco, for every format the decks play, so that goal 4 holds by construction. Today's per-file lead (`auditionLead`, the element's decoder against the program) and the waveform's own shift (ffmpeg against the program) are the two known ones.

## Approaches

1. **A key lock of our own on the media element's output.** Small change, ±1.3 ms measured. Rejected by Vicent: 120 ms of delay on PLAY and CUE with ♪ on, which cannot be hidden without the audio ahead.
2. **The decks' own engine, track in memory.** Chosen («sí»). No added delay, ±0.25 ms between decks measured, sample-exact jumps and loops, and the clock noise that sync fights today is gone. Costs: the decks' transport is rebuilt, a load takes 1 to 2 s, and each deck holds its track in memory.
3. **Key lock off by default and a finer sync.** Already done for the part that helps (sync now trims slips of a few ms). Does nothing with ♪ on.

## My calls (not Vicent's; say if any is wrong)

- **The stretcher is Signalsmith Stretch** (MIT, WASM in an AudioWorklet): the one measured. If the listening check below fails on real music, the fallback to try is Rubber Band's real-time engine (GPL: licence to check before use) before giving up on the approach.
- **Plain voice at 0 % and with ♪ off**, so most of what a DJ plays is never processed. The measurement showed the stretcher is not transparent even at unity (clicks came out 45 % higher), which is why it must be bypassed when it has nothing to do.
- **The hook keeps its shape.** `useMixDecks` talks to a deck voice through the small surface it uses of the media element today (position, rate, play, pause, ended, key lock), so the rules written and tested this month (master hand-over, cue preview, quantize, loops, sync by grid) are kept, not rewritten, and their tests stay valid.
- **Decode in the main process with ffmpeg**, streamed to the renderer as PCM, unless the builder measures that Chromium's `decodeAudioData` has exactly the element's offsets for every format. Reason: ffmpeg is what draws the waveform, so sound and picture share one timeline.
- **Memory budget: 250 MB per deck at most** for a 10 minute track, measured in the built app; the stretcher is fed a window around the playhead rather than a second whole copy. A track too long for the budget (a recorded set) plays through today's element path with key lock off, and its ♪ is dimmed. If measuring shows the budget cannot be met, I come back before going on.
- **Load time budget: 2 s for a 7 minute MP3 on this Mac, never blocking the window.** The cover, title and waveform show as today while it decodes.
- **Tempo moved while a locked deck plays** is applied on the engine at a time on the clock, with the position formula kept exact across the change (tested with a tempo ramp).

Calls made while building (08/12/2026):

- **A track whose length nobody knows is tried in memory**, as every track that fits is, and so is one whose length the collection has wrong. Its decode is stopped once it runs past the frame cap below, and the track streams through the element instead, with ♪ dimmed: the budget holds for it too, at the cost of the decode it began.
- **The memory cap is counted in frames, not seconds**: the frames 660 s is at 44.1 kHz (29,106,000, 233 MB of stereo float). The decode is at the context's rate, which is the device's, so a cap in seconds held 9 % more at 48 kHz and twice as much at 96 kHz. In frames a deck holds the same bytes at every rate: up to about 606 s in memory at 48 kHz and 303 s at 96 kHz. A longer track plays through the element with ♪ dimmed, as a set does at 44.1 kHz.
- **A deck that let go of its file** (a conversion asking for it) decodes it again on its next use: 1 to 2 s before it plays again, as a load takes.
- **Leaving the player closes the mixer's audio context**, and the next track loaded makes a new one. Nothing of the mixer stays alive off screen, at the cost of a fresh context on every return.
- **PLAY on a deck that ran out starts the track over from 0**, as the media element the hook was written against did.
- **A loop whose out lies past the track's last sample is cut there**, so it goes round on sound and not on silence. Cut, it is no longer a whole number of beats: a loop set in the track's last bars goes round off the beat (Vicent told).
- **A stopped streamed deck (over 660 s) started into the other deck's beat** is put a start lead back (11.6 ms × its rate), because an element sounds from where it stands the moment PLAY reaches it, a lead before a deck in memory. A start from the DJ's own cue, Quantize off, starts on the cue. Not covered: a seek that lands while such a deck is still starting is placed without the lead; with SYNC on, the trim walks it back in about half a second.
- **A deck's grid is kept rising, and a beat nearer the last one kept than 100 ms (600 BPM) is dropped**, as it is read into the deck: two beats on one instant, beats 1 ms apart and a grid stepping back gave sync a tempo of 0, a 500th or hundreds of times the track's own. The floor is absolute and far under any beat, so a grid that changes tempo or doubles it keeps every beat. The earlier beat is kept, with the bar's start if the twin dropped under the floor had it. A step that still passes (a stray beat over 100 ms from the last, a step skipping beats) cannot be told by a rule, so sync holds the follower's tempo within √2 of its matched rate, the reach half or double time leaves it, and bends it on top. Past a grid's first or last beat sync counts beats at the grid's median step, not at the step of the edge's two: a stray last beat 120 ms after the one before had the follower seeked several times a second through the outro. A rate that is no number is still ignored by both voices, as a backstop only.
- **Sync runs on the screen's frames, which stop while the window is hidden**: a bend caught mid-walk then ran on, up to 4 % off, and a follower left at the last beat's local tempo drifted (468/469 on two 128 BPM grids in whole ms, 0.21 % slow, a flam after about 15 s). Hidden, the follower plays at the tempo it is matched to, with no bend and no per-beat ratio, and the walk starts afresh from the decks seen at that tempo on the first frame back. The cost: a grid whose tempo really changes (a vinyl rip, an edit) is not followed while the window is hidden, and the follower drifts by what the grid wanders until it is back.
- **A jump feeds the stretcher only the 4 s it sounds**, and the quarter second before them, and the window is filled 150 ms after the last jump, on a playing deck or a stopped one (PLAY fills it too). A scrub's moves come closer together than that, so a steady drag no longer copies a whole window per mouse move; a drag that pauses longer than 150 ms copies one 30 s window (about 10 MB) per pause, by count of the samples fed, not measured. A jump back by less than the 5 s a window keeps behind the playhead, right after a jump, is a jump of its own.
- **A window a jump starts begins a quarter second before the target**: the real track there, silence before its first sample. The spectra that lead up to a key-locked start read up to a stretcher block before it (75 ms of track at half speed, 120 ms at double, the served worklet in node), and the new window was laid in the worklet's count right after the old one, so they read the old window's tail and the first kick after a far jump was built from unrelated audio.
- **The stretcher is fed nothing past a loop's end while it goes round** (what was fed before the loop was set stays until the next jump); the window a jump left behind on a stopped deck is let go of a start lead after the jump is heard, by a timer, instead of at the next PLAY; and at once while the mixer rests, its context suspended and its time standing still, as nothing then reads any window.
- **The voice is picked by the deck's tempo, and at 0 % by how far its rate is from 1.** The tempo is the deck's fader, or for a synced follower the tempo it is matched to; the rate is that times sync's per-beat ratio of the two grids, its bend, and a held nudge. Key lock off plays plain, always. Key lock on and a tempo off 0 % plays the stretcher, and stays on it while sync takes its rate through 1. Key lock on at exactly 0 % plays plain while the rate stays within 0.3 % of 1 (about 5 cents, below what is heard), takes the stretcher as soon as it leaves that band, and comes back to plain only once the rate has stayed inside it for 1 s of context time, counted from the instant the change that brought it back is heard. Two 128 BPM tracks with grids in whole ms step 468 and 469 ms, a per-beat ratio of 0.21 %: inside the band, so a follower matched at exactly 0 % never swaps for it (it crossed between the voices every few beats before, a 20 ms crossfade and a stretcher start right after the kick each time). A held nudge (4 %, about 68 cents), sync's coarse walk (4 %, up to about 2.5 s) and its trim (1 %) go past the band and keep the key, as the media element did: one swap in, one swap out a second after they end. The cost: a key-locked deck at 0 % plays the stretcher for a second after each nudge or walk.
- **Open question for Vicent: a voice that cannot be built is only logged.** The deck stays empty and the log names the file and the reason; the DJ sees no message. Whether he wants one is his call; no UI was added.
- **A stretcher that cannot be made costs the deck its key lock, not its sound.** The stretcher is a worklet and its WASM; one not up after 5 s is given up on. The deck plays with the plain voice, its ♪ dimmed as a set's is, and the log says why once, with the file.

## Order of work

1. **Listening check first, before anything else is built.** A throwaway harness in the built app: two tracks of Vicent's choosing in memory, ♪ on, tempo moved, with a switch between today's key lock and the new one. He listens for sound quality and for the beat. Nothing else starts until he says the new one is at least as good to the ear. Also measured there: CPU of two locked decks, memory per deck, decode time.
2. The decode path and its timeline, with the codec fixtures the repo already has.
3. The deck voice (plain and locked, one position), under the hook's existing tests.
4. Sync, jumps and loops on the engine's clock.
5. The media element kept only for tracks over the memory budget, the click measurement repeated in the built app as the acceptance test of goals 1 and 2.

## Acceptance

- The click measurement, run against the built engine: two decks at 120 and 124 BPM synced, ♪ on and off, tempo at 0 %, +1.9 %, +3.4 % and −4 %: every pair of kicks within 2 ms; the first sound after PLAY no later than 5 ms over the machine's own output delay.
- A hot cue, a beat jump and a loop land within one sample of their target.
- For MP3, AAC/M4A, FLAC, WAV and AIFF fixtures, a click placed at a known program time is heard under the playhead within 1 ms of where the waveform draws it.
- The whole suite green, exit code 0; the decks' existing behaviour tests unchanged in meaning (any assertion that must change is reported with what the app stops doing, before the commit).
- Vicent mixes two real tracks with ♪ on in the built app and says it holds.

## Constraints

- Tests first, by exported functions and data-testid, never CSS classes. Comments say why.
- Zero React renders per playhead frame still holds.
- Tests and tools never touch a real library, the home directory or ~/Library; synthetic fixtures only.
- One heavy task at a time under `lockf /tmp/surco-heavy.lock`; a /code-review before main; lint, type build and the full suite on the merge result.
- No forced reanalysis; nothing persisted changes format.

## Left to the builder

- The exact shape of the deck voice interface and how the worklet and WASM are bundled by electron-vite and allowed by the app's content security policy.
- The crossfade length between the two voices.
- How PCM travels from main to the renderer (protocol stream or transferable buffers) and at what sample format.
- How a wandering grid's local tempo is fed to the engine (scheduled rate changes against per-frame trims).

## Measured

Measured on 08/12/2026 in the built app on this Mac (context at 44.1 kHz, a 256-frame callback, `outputLatency` 17 ms), quiet launch, throwaway profile, a synthetic Traktor collection, by `apps/desktop/.claude/skills/run-desktop/worst-case/measure-decks.mjs`. The mixer's output is recorded in the page by a tap attached from outside (every recorded sample carries its context frame, pinned by a pulse started at a known frame); nothing reaches the speakers. Click tracks at 120 and 124 BPM, deck A on the left channel and deck B on the right. Values are max |error| over n unless said.

Five runs:
- **The whole table on Chromium's fake output** (`--fake-output`). The Mac's output is the display's USB speakers, whose clock stops while the display sleeps, and with it the context's.
- **The plain rows again on those real speakers** (`--plain-only --only sync,landing`, display kept awake). That is where the main thread's lag behind the audio thread was first seen.
- **The ♪ on rows again after the stretcher's timing fix** (`--fake-output --locked-only --only sync,play,landing,locked48k,loops,swap`, run again after the review's fixes), on kick tracks at 120 and 124 BPM with the same grids and hot cues, each kick timed by cross-correlation with the kick a perfect key lock plays at the deck's rate. Under key lock a click's peaks and carrier cycles may move while its sound does not, so neither a centroid nor a correlation on its 2 kHz carrier times it soundly (a correlation can read a cycle, 22 frames, off). The same script run on a build with the worklet as it was gives the "before" figures.
- **After the second and third rounds** (`--locked-only --only env,sync,nudgeLocked,nudgeKicks`, real speakers): the ♪ on sync rows and a nudge on an exactly matched key-locked pair, with the band and hold below («My calls»).
- **The rows the code review's fixes touch, again** (`--only env,sync,landing,swap,scrub,processors` on the real speakers, display kept awake; the ♪ on sync rows run twice), with an exactly matched pair added (kicks at 120 BPM on both decks, ♪ on, 0 %) whose voice changes are counted, and 12 tracks loaded one after another on a key-locked deck.

A first run found four defects (♪ on silent, starts up to two render quanta late, clicks at jumps, 2.5 times the decoded track resident). They are fixed:
- The stretcher's buffer walk is patched where the app builds the worklet.
- The stretcher's timing (a second round, see the ♪ rows): its input is looked up at each of its spectra instead of once per render quantum; a start or a jump starts it again at its instant with the spectra that would have led up to it, so it sounds there as if it had been playing; a loop is read round; a change no longer removes an earlier one still to come; each spectrum takes the pitch of the segment it is made for; and a jump outside the stretcher's window leaves the old audio readable until it is heard.
- Every start and change is scheduled two of the context's callbacks ahead (11.6 ms here), with the clock read at that instant, once per task. A start the context has caught up with is moved to a fresh reading and logged. No start needed that in either run.
- Jumps, pauses, PLAY and the voice crossed out fade over 3 ms, and so does a deck let go of while it plays (a track loaded over it, the player left): its channel and the mixer's context are let go of once the fade is heard.
- The decode is written straight into the voice's buffer.

| Limit | Measured | |
|---|---|---|
| Synced kicks within 2 ms, ♪ off, 0 / +1.9 / +3.4 / −4 %, 20 s | Real speakers: 0.001 / 0.003 / 0.001 / 0.001 ms (n 41 / 42 / 42 / 40), first pair included. Fake output: 0.001 / 0.003 / 0.001 / 0.001 ms (n 41 / 41 / 42 / 39) | pass |
| Synced kicks within 2 ms, ♪ on | After the code review's fixes, real speakers: 0.78 / 0.62 / 0.64 / 0.84 ms; mean −0.57 / −0.44 / −0.34 / −0.31, sd 0.15 / 0.08 / 0.12 / 0.23 (n 40 / 40 / 41 / 38), the same in both runs to 0.01 ms; no voice changed while they played. Fake output before them: 0.51 / 0.62 / 0.64 / 0.84 ms; mean −0.45 / −0.44 / −0.34 / −0.30, sd 0.05 / 0.08 / 0.11 / 0.23 (n 41 / 40 / 41 / 38), first pair included; only kicks the recording begins or ends inside left out, no other kick cut. Before the timing fix, same kicks: 2.13 / 2.17 / 2.00 / 1.80 ms, sd 0.64 / 1.01 / 0.98 / 0.96 (by click centroid then: 2.81 / 2.43 / 2.51 / 2.68 ms) | pass |
| An exactly matched pair, ♪ on, 0 %, 20 s, plays the plain voice with no change of voice | 0 ms (n 40 and 39); 0 stretcher starts, 0 stretchers turned on or off, 0 plain sources started while both played. Traktor's grids are exact, so sync's rate stays 1 here: the case of a grid in whole ms, whose rate lands on 1 on some beats only (48 stretcher starts in 64 beats before the fix, none after), is held by `useMixDecks.voice.test.tsx` on the real voices | pass |
| A nudge on a key-locked deck at 0 % holds its key: an exactly matched pair, ♪ on, the follower (a 1 kHz tone) nudged ahead 4 % for 1.5 s | The tone at 1000.39 Hz during the nudge (+0.67 cents; 1000.00 before and after, against 1040 Hz, +68 cents, with the pitch following the rate); the stretcher on once at the press (11.6 ms on, the start lead) and off once 1.032 s after the release (the 1 s hold, the start lead and the 20 ms crossfade). The ♪ on sync rows again with this rule: 0.78 / 0.59 / 0.64 / 0.84 ms, no change of voice; the matched pair 0 ms, no change of voice. On kicks (A on the left, B on the right), the same nudge: B's kicks against A's 0 ms before it (n 8), −60.137 ms between the release and the swap back (n 2, the 60 ms the nudge moved B), −60.136 ms after it (n 13, sd 0): the swap back does not move the deck. B's kicks after it sit 0.009 ms from where the plain source was asked to play them, and the place the deck shows is 0.025 s from the source's (the time shown has tenths) | pass |
| First sound after PLAY ≤ 5 ms over the machine's output delay | Plain: 11.61 ms lead + 5.99 ms limiter + 0.38 to 0.61 ms (n 5). ♪ on: 11.61 ms lead + 5.99 ms limiter + 0.38 to 0.66 ms (n 5); before the timing fix 15.9 to 19.0 ms of the stretcher instead | miss: lead and limiter by design; ♪ on now adds nothing |
| Hot cue within one sample | Plain 0 % and +3.4 %: −0.081 and −0.088 frames, sd 0, on the real speakers and the fake output alike (n 5 each; the click centroid's own bias). ♪ on +3.4 %: +11.54 frames, sd 0 (n 5); before the timing fix +79 mean, 17 to 130, sd 44 | pass plain; ♪ on is the stretcher's own 0.26 ms, the same every time |
| 4-beat jump within one sample | Plain: 0 and 0.002 frames (n 5 each, both runs). ♪ on +3.4 %: −1.1 to +3.6 frames, sd 1.7 (n 5); after the code review's fixes −2.0 to +3.6, sd 2.0 (n 5); before −86 to +68, sd 68 | pass plain; ♪ on within 4 frames |
| 4-beat loop, 16 rounds, within one sample | Plain 0 % / +3.4 %: 0 / 0.032 frames per round, 0 / 0.052 after 16 rounds, the same again after a loop left or lengthened inside the lead restarts the plain source. ♪ on +3.4 %: sd 7.5, 13.6 frames max per round, 14.6 frames max from the line of beats (n 61 / 65); before sd 52, 103 max | pass plain; ♪ on as above |
| No click at a jump | Hot cue step against the tone's own: plain 0.999× (n 5), ♪ on 1.001 to 1.003× (n 5); swap plain→locked and back 1.03×; jump outside the stretcher's window: no gap over 1.2 ms, the same after its window was made to start a quarter second before the jump (♪ on hot cue 1.002×) | pass |
| ≤ 250 MB per deck, 10 min track | Decoded storage 219 MB (202 MB of samples plus room); renderer RSS +280 MB after a forced GC, +327 MB peak while loading. 7 min: 192 MB RSS a deck for 141 MB decoded (1.36×) | storage pass, RSS over the 250 MB |
| Room never written stays out of memory | A 661 s AudioBuffer (222 MB) left untouched: +0.1 MB RSS; 60 s of it written: +20.3 MB (20.2 MB of samples); all of it: +222.6 MB | pass |
| Load ≤ 2 s for a 7 min MP3, window never blocked | 518 and 513 ms from the key to the voice, no frame over 40 ms. 10 min at 48 kHz: 1031 ms, one 65 ms frame (a 75 ms task). After the final fixes, on a machine busy with other work (load average 13 to 38): 542 and 605 ms, no frame over 40 ms; 10 min at 48 kHz 1502 ms, one 66 ms frame (an 81 ms task) | pass |
| Sound within 1 ms of the waveform | MP3, M4A, FLAC, WAV, AIFF: −0.002 ms. Track over 660 s on the element: −0.79 ms mean, 2.30 ms worst (n 12); after the element's stopped-cue fix −1.00 ms mean, 2.92 ms worst (n 12), the element's own clock against its sound | pass in memory, miss on the element |
| A swipe on a playing deck's waveform keeps its progress | 8 real wheel steps of 40 px on a 1440 px waveform, 3 trials: 6500 ms travelled in 7 steps each, placed from where a change lands; placed from the drawn playhead (before), 6000 ms, a beat lost per trial | pass |
| A key-locked deck (+3.4 %) dragged back across its overview for 2 s, 117 to 119 real mouse moves (210 s of a 300 s track, every move outside the stretcher's window, the window filled 150 ms after the last) | Sounds where it was let go: a sweep's pitch read 1 s later puts it +0.83 / −0.17 s from the place the deck shows (two runs; the reading is ±1 s). Renderer RSS 384 MB before, 491 to 493 MB at the drag's peak, 473 to 475 MB after it and a page collection, 468 to 470 MB 20 s later; four drags more add 0 to 3 MB each. After leaving the player (both decks ejected, the context and its worklet closed) 360 to 363 MB, with the page's array buffers at 4.6 MB. Before a jump was cut to the seconds it sounds: 593 to 606 MB peak, 625 to 627 MB after, 491 to 492 MB after leaving the player. The same drag, five times, on the deck stopped with the mixer at rest (its context suspended, as it stays through the drags), 117 to 121 moves each: the stretcher holds 10.1 MB after every drag, one window, by the buffers fed to it and dropped; renderer RSS +12.6 MB over the five. After the code review's fixes, with each jump's window a quarter second longer: heard +0.75 s from the place shown, the stretcher holds 10.2 MB after every stopped drag, renderer RSS +1.6 MB over the five | sound pass; memory kept by the renderer, see below |
| A stretcher let go of stops in the audio thread | 11 tracks loaded and played on a key-locked deck at +3.4 %: 11 stretchers built, 11 closed their ports as they let go (the 10 before the last and the one the deck held before), so only the one in use is left; renderer CPU with the deck stopped 0.08 % | pass |
| CPU, two decks playing | Renderer 1.18 % both plain, 1.36 % both locked, 1.21 % with eight idle stretchers | |
| Key lock toggled on a synced B; tempo across 0 on A, both ♪ on | Locked B against plain A: 0.023 ms max (n 10), 0.020 after the code review's fixes, before 2.65. A at +1 / 0 / −1 %: 0.30 / 0.45 / 0.47 ms (n 9 / 8 / 7), 0.30 / 0.44 / 0.46 after, before 2.05 / 2.33 / 2.37 (click centroid both) | pass |
| A 48 kHz file on the 44.1 kHz context, ♪ on +3.4 % | Hot cue +11.58 frames, sd 0 (n 5), as the 44.1 kHz file's +11.54. A 1 kHz tone in it plays at 1001 Hz (n 5, a 1 s count of rising zero crossings, ±1). Before the pitch fix the stretcher took no pitch from the deck and the file played 1.47 semitones off its key | pass |

What separates the drawn playhead from the sound: the playhead is drawn where the voice is sounding on the context's clock, and what is heard comes later by the mixer limiter's 6 ms lookahead plus the output's latency (17 ms here). Both were there before this engine.

What still misses and why:

- **♪ on lands a few hundredths of a millisecond per percent of tempo off the plain voice, the same way every time.** A spectrum is not stretched inside itself, so a kick is heard moved by the tempo change times its distance from the centre of the spectra that carry it: a kick by cross-correlation lands +6 to +28 frames at +3.4 % and −17 to −41 frames at −4 % from where the rate puts it, sd about 5 (offline, the served worklet with its wasm). It shrinks with the stretcher's block (with 30 ms blocks instead of 120, a kick's half and a click's a third), which is what separates it from timing of ours; at a rate of 1 it is 0. Between synced decks it stays under 0.9 ms.
- **PLAY sounds 18 ms after the press, ♪ on or off, beyond the machine's own delay**, on a mixer that is awake and a 256-frame callback, as measured here. 11.6 ms is the start lead that makes every start land on its sample, two of the context's callbacks; 6 ms is the limiter's lookahead. On a device with a 10 ms callback the lead is about 20 ms, and PLAY about 26 ms. On a mixer at rest (3 s after nothing plays) the context's resume comes before it, as before this engine.
- **A track over 660 s, on the element, sounds −1.00 ms off where the waveform draws it on average and 2.92 ms at worst (n 12)**, past the 1 ms the tracks in memory keep: the element's own clock against its sound, which this engine does not reach.
- **A jump on a playing deck costs the audio thread 1.0 ms once** with ♪ on, measured on Chromium's audio thread by `check-stretch-loads.mjs` (three spectra made ahead of the jump plus its own; 0.025 ms for an ordinary render quantum, against a 5.8 ms callback). Two key-locked decks jumping in the same callback take 2.0 ms, 34 % of the callback; this is accepted. Not measured, estimated from those 2.0 ms: about 69 % of a 128-frame callback at 44.1 kHz (2.9 ms); at 48 and 96 kHz a 256-frame callback is 5.3 and 2.7 ms, so at least 38 % and 75 %, likely more, as the stretcher's blocks hold more samples there. A start from silence, PLAY or a synced start, has its spectra made one per render quantum in the start lead before it: 0.26 ms in any one quantum, 0.53 ms for two decks.
- **A scrub leaves about 90 MB in the renderer, and about 95 MB stays after leaving the player** (RSS less the page's array buffers: 264 MB before the drag, 355 to 358 MB after leaving). No deck holds it: the stretcher library hands every dropped chunk back to the page, the worklet keeps only the live window and the windows of jumps not yet heard, and the page's array buffers fall to 4.6 MB once both decks are ejected, with the context and its worklet closed. What stays is memory the renderer's allocator kept after the copying, and it grows with the copying: when every move fed a whole window (35 s, 12 MB, about 1.4 GB over a drag) it was about 240 MB after the drag and 210 MB after leaving the player. A jump now feeds only the 4 s it sounds, and the window is filled 150 ms after the last jump. Further drags add 0 to 3 MB each, so it does not add up drag after drag. Measured on the fake output only.
- **Memory.** The decoded track itself is 1.08 times its samples. The rest of the 1.36 times a deck is allocator memory beside it (`partition_alloc` and `malloc`), not a second copy of the track.
