---
name: run-desktop
description: Build, run, and drive the Surco desktop app (Electron). Use when asked to start Surco, run the desktop app, build it, take a screenshot of its UI, drive the player/editor, or verify a renderer change in the real app.
---

Surco is an Electron app (`apps/desktop`, package name `surco`): a React 19 renderer
in a Tokyo-Night UI for cleaning up DJ track metadata. Drive it via
`.claude/skills/run-desktop/driver.mjs`, which launches the **built** app with
Playwright's `_electron` and steers the renderer (inject a track, open the player,
screenshot). This is verified on **macOS** with a real window — there is no headless
Linux path here.

All paths below are relative to `apps/desktop/`.

## Prerequisites

- macOS with a display (the window is headed; screenshots capture the real window).
- `pnpm` and Node (already set up in this repo).
- Electron's binary must be installed at the **repo root** `node_modules/electron`
  (it is, via pnpm hoist). The copy under `apps/desktop/node_modules` has no binary —
  the driver resolves Electron from the root on purpose.
- `ffmpeg-static` at the repo root (ships with the app's deps) — the driver uses it to
  synthesize a tone WAV so the player has audio to load.

## Setup

The driver's one dependency (`playwright-core`) lives in **this skill's own**
`node_modules`, kept out of the app manifest so the project's `package.json` stays
clean. Install it once:

```bash
cd apps/desktop/.claude/skills/run-desktop && npm install
```

`playwright-core` reuses Electron's bundled Chromium — no browser download.

## Build

The driver runs the compiled app in `apps/desktop/out/`, so build first (and rebuild
after any renderer/main change you want to see):

```bash
cd apps/desktop && PATH="$(git rev-parse --show-toplevel)/node_modules/.bin:$PATH" electron-vite build
```

Note: `pnpm build`/`pnpm test` trigger a `pnpm install` prehook that fails on this repo's
ignored build scripts — call the underlying binaries directly (as above, and for tests
below) to skip that.

## Run (agent path)

From the skill dir. **smoke** does the whole flow and exits non-zero on failure:

```bash
cd apps/desktop/.claude/skills/run-desktop && node driver.mjs smoke
```

It launches the app, injects a 5s tone WAV (as if opened from Finder), double-clicks the
track row to open the floating player, hovers it, and writes `/tmp/surco-player.png`.
Expected stdout:

```
OK player up, volume pill shows "100%", screenshot: /tmp/surco-player.png
```

**Always open and look at `/tmp/surco-player.png`.** The player card sits bottom-left with
the volume slider, transport controls, and the editor panel filled on the right.

**repl** mode drives it interactively — feed commands on stdin (wrap in tmux for a live
session, or pipe for a script). A full open-player flow:

```bash
cd apps/desktop/.claude/skills/run-desktop
printf 'launch\ntone 5\nplay\nss player\nquit\n' | node driver.mjs repl
```

Commands: `launch` · `tone [secs]` (make + open a tone WAV) · `open <wavPath>` ·
`play` (double-click the track row → open the floating player) · `ss <name>`
(→ `/tmp/surco-<name>.png`) · `click <selector>` · `hover <selector>` (to raise a
tooltip before `ss`) · `eval <js>` (prints JSON) · `win <w> <h>` (size the window so
`ss` lands at exactly w×h) · `park` (move the pointer to a dead corner) ·
`scrollto <selector>` (bring a panel into view inside the editor's own scroller) ·
`quit`.
Selectors use the renderer's `data-testid`s — e.g. `[data-testid="player"]`,
`[data-testid="track-row"]`, `[data-testid="player-volume-slider"]` (its
`aria-valuetext` carries the %).

After `tone`, the player is **not** open yet — run `play` (or `click`/`eval` your own
double-click) to mount it; `eval document.querySelector('[data-testid=player]')!=null`
confirms.

## Run as Windows (simulated)

Most users are on Windows, where there is no Apple Music. Set `SURCO_SIMULATE_PLATFORM`
and the driver launches through `simulate-platform.mjs` instead of the main entry:

```bash
cd apps/desktop/.claude/skills/run-desktop
printf 'launch\ntone 5\nss win\nquit\n' | SURCO_SIMULATE_PLATFORM=win32 node driver.mjs repl
```

- Both halves see `win32`: the main process (`process.platform` is redefined before the
  app loads) and the renderer (`window.api.platform`, read by the preload from the env).
- Its own profile: `~/Library/Application Support/Electron-win32`, so a first run shows
  the Windows wizard and never touches the normal driver profile. Delete it to start over;
  write Mac-synced settings into it with `window.api.saveSettings` to test that case.
- `simulate-bin/` goes first on `PATH`: `osascript` exits 127 like a missing binary and
  logs every call to `Electron-win32/simulated-calls.log` (any line there is an Apple
  Music path reached on Windows); `tasklist`/`taskkill` answer as if no DJ app runs.
- What it does NOT simulate: Windows paths and drive letters, `EPERM`/`EBUSY` on rename,
  the Recycle Bin, the title bar and menu bar. Those still need a real Windows.

## Website captures

Two scripts regenerate the screenshots the website shows, in every app language (es, en,
de, fr, pt-BR, ja), so a language added to the site later needs no new captures. Build
first; both launch the `out/` of the tree they live in.

```bash
cd apps/desktop/.claude/skills/run-desktop
node use-case-shots.mjs [caseId ...] [--lang es,en]   # /casos-de-uso Settings tabs
node guide-shots.mjs [sectionId ...] [--lang es,en]  # /guia walkthrough
```

- `use-case-shots.mjs` marks the settings each recipe names; `recipe-labels.mjs` names
  them in languages the website does not carry, through the app catalogues.
  It prints any setting or value it could not find: that capture would contradict its recipe.
- `importarwav`, `convertirmp`, `exportarmp` and `fichamp` are for the pages about WAV and MP3
  (`convertShots` in `apps/web/src/lib/convertPages.ts`), not for the guide.
- Every guide shot is a crop, three device pixels a point: a scene's `frame` names what to keep
  and `save()` writes the size to `apps/web/src/lib/guideShots.json`, which the pages declare and
  `guideShots.test.ts` checks against the files. `importar` and `lista` list the tracks of
  `$SURCO_HERO_DIR` (default, the hero's folder on the NAS); a copy with covers looks better.
- The shots are public and the DJ's playlists are not: `rekordboxClone(lang)` renames the clone's
  folders by their id (`PLAYLIST_NAMES`) before any scene opens it, and the reference track's
  Grouping is emptied. Look at a new shot for real names before committing it.
- `guide-shots.mjs` plays every scene on a copy of the reference track (Tina Cousins, Pray, on the
  NAS) and needs the network for the live search. The rekordbox scenes run on an APFS
  clone of this Mac's collection, kept as `$TMPDIR/surco-guide-rekordbox-<lang>`; conversions go to a throwaway profile. Most of them
  never save. The two that do (`rejilla` and `sesion`) get a clone to themselves, made
  anew and removed after the shot, so rekordbox must be closed when they start.
  The grid and cue scenes (`rejilla`, `rekordbox`) share one launch. The flow menu is only
  opened. Cuadrar would leave the reference track's grid alone, so `rejilla` first saves it
  40 ms late in every tempo zone (`ZONE_STEPS`, one stop of the playhead in each) and then
  presses Cuadrar, which saves the grid it lays; the shot waits, pointer away, until the
  dashed lines of the grid it replaced are gone. The smart list scene (`listas`) waits for
  the number under the rules, which needs the tags of the whole collection read off the
  NAS, and cancels the dialog. The first profile to count leaves its index in
  `$TMPDIR/surco-guide-tag-index.json` and every later launch starts from it; delete the
  file to read the collection again. Every scene launches with Music hidden, so no profile
  copies Music's Grouping into the audio files.

## Worst-case data (break-ui)

The fixtures and captures behind the /break-ui passes over the list, the editor, the
playlist tree, the filter bar, the zoom and a row carrying many marks. Build first; every
script launches the `out/` of the tree it lives in, quietly, one app at a time.

```bash
cd apps/desktop/.claude/skills/run-desktop/worst-case
node fixtures-list.mjs      # demo, worst (16 files: RTL, CJK, emoji, 2 h set…), one, big (1,000), marks
node fixtures-editor.mjs    # editor, editor-demo: long tags, odd covers, multi-line comment, BPM 0
node fixtures-traktor.mjs   # nml-*: 12,345 tracks, 9 levels deep, blank and Arabic names, 300 crates
node shoot-list.mjs worst es dark 1080x620 1 1 normal
node shoot-editor.mjs editor es dark 1080x620 all
node shoot-tree.mjs nml-worst es dark 1080x620
node shoot-filters.mjs worst de dark 1080x620
node shoot-zoom.mjs editor worst es 1080x620 1,1.25,1.5,2
node shoot-marks.mjs 1080x620
```

- Everything lands in `$WORST_DIR` (default `/tmp/surco-worst-case`): `fx/` the files,
  `*shots/` the PNG and a JSON of what each capture measured (cut text, overflow, widths).
- Leave a few seconds between two runs; launching apps back to back times out.
- `shoot-zoom.mjs` captures through `capturePage`, since a Playwright screenshot of a zoomed
  page is cropped. With `STEPS=6` it presses ⌘+ six times and records the window it grows to.
- `shoot-marks.mjs` adds clones of a real mark to the first row: played, backup, matching
  and replaced need a DJ program to appear, so the many-marks case is simulated.

## Memory load test (rekordbox)

`soak.mjs` checks that the renderer's heap stays flat while a DJ works through a big rekordbox
list, the shape that crashed 1.34.1 for a user with 13,245 rows open (background analysis kept
every swept waveform for minutes and the renderer ran out of heap). Build first, then:

```bash
cd apps/desktop/.claude/skills/run-desktop
node soak.mjs [--tree <repo dir>] [--tracks 40] [--budget 600]
```

- It runs the build in `--tree` (default: this tree) on a fresh profile with default settings,
  so background analysis and list waves are on, as for a new user. The driver profile is never
  used: settings left there by other sessions made earlier measurements test another app.
- The fixture is built once in `$TMPDIR/surco-soak` from this Mac's rekordbox collection: an
  APFS clone of `master.db` and `share/`, 80 analysed tracks with cues copied from the NAS, and a
  13,280-row playlist `SOAK BIG` of APFS clones of them. Every row is a local copy, so the
  retagging it does never reaches the real library. Delete the folder to rebuild it.
- For each of `--tracks` rows it selects, applies the first catalog match, taps a genre chip,
  updates the tags and every third row plays it, with the window muted. After each one it forces
  a garbage collection and reads `JSHeapUsedSize`: the heap that is left is what the renderer
  dies of. `performance.memory` and the process working set do not measure this.
- Exit 1 when the renderer crashes, when the retained heap passes `--budget` MB, or when it
  still rises more than 50 MB over the last 10 tracks (a leak that has not hit the budget yet).
  Measured on 13/11/2026 on this fixture: v1.34.1 rose about 28 MB a track without end (620 MB
  at track 20); the fixed build climbs while the grid check walks the list and then holds at
  370-380 MB from track 28 on.
- The app quitting cleanly mid-run (code 0, no signal) is how a SIGTERM from outside ends it:
  another session cleaning up Electron processes. Run it again.

## Memory load test (Traktor)

`soak-traktor.mjs` is the same check on a 25,000-track Traktor collection built by
`big-fixtures.mjs` (copies of the rekordbox fixture's tracks, real cues, crates, a sessions
folder and a History folder). Unlike the rekordbox soak it jumps to a different place in the
list for every track and scrolls 1,500 rows every ten, because a 40-track run at the top of the
list never found the leak that held 2.4 GB on 14/11/2026. `node soak-traktor.mjs [--tree <repo
dir>] [--tracks 60] [--budget 600]`; same exit rules as the rekordbox soak, plus two more: a
lost heap reading fails the run, and "lost its connection to the app" means Playwright dropped
the page while the app kept running (seen twice around 16 minutes in, on 15/11/2026): run it again.

## Finding what is slow or what holds memory

The gates say that something got slower or heavier; these three say where. All of them read a
built tree (`--tree <repo dir>`, this one by default), name functions by their source file and
line through the build's source maps, and run under `caffeinate -dims` like the gates.

`node profile-select-all.mjs [--program engine|virtualdj|rekordbox]` opens the big list of that
program, selects one track and presses ⌘A with the CPU profiler on. It prints how long the key
took and the functions that spent the time, by their own time and by everything under them.

`node profile-memory-traktor.mjs [--tracks 60] [--snapshot <path prefix>] [--snapshot-at 14]`
walks the Traktor collection as `soak-traktor.mjs` does, with the heap's allocation sampling
on. It prints the heap after every track and, at the end, which lines allocated what is still
alive. With `--snapshot` it also writes `<prefix>-mid.heapsnapshot` after the track
`--snapshot-at` names and `<prefix>-end.heapsnapshot` at the end, about 400 MB each: keep them
out of the repo.

`node --max-old-space-size=8192 analyze-heap-snapshot.mjs --snapshot <file> --props a,b,c
[--depth 16] [--buffers]` counts the objects in a snapshot that carry every property named and
prints the five commonest chains of what keeps them alive, each closure with the line that
created it. `--buffers` looks for array buffers over 30 KB instead. Compare the count between
the mid and the end snapshot: a number that grows with the tracks walked is a leak, and the
chain says who holds it. A closure made in a render holds everything that render could see,
which is how a query function written inside a hook kept every past editor alive (19/11/2026).

`worst-case/profile-player.mjs [--only scenes] [--throttle 4] [--nas 'path|path'] [--nas-titles 'a|b']`
plays two 6 to 7 min MP3s on the player's decks and in the cue editor (folded and maximized) and
says, per scene, the main thread's busy and script time per second, the longest frame, the CPU
profile by source line, and how far the playing wave strays from an even path (`written`, in 2x
screen pixels, read from each write of the slid layer with the frame it was written in).
`playerLatency` times a load to the first sound on the deck's meter, PLAY pressed at once and
after a wait. `--throttle` slows the renderer's CPU as on a modest laptop. `--trace` also saves the renderer's
timeline (style, layout, paint, GPU) as `<scene>.trace.json`, for frames long with little script. `--nas` adds tracks
read in place from a mounted volume, never written. Results in `$TMPDIR/surco-profile-player`.
Measured 10/12/2026: the maximized editor's script went from 65 to 27 ms a second (214 to 71 at
4x) and its wave's worst stray from 2.8 to 0.7 px once it slid outside React.

## Gates run in the background

On macOS every script here that launches the app (`driver.mjs`, the three gates, the guide,
use-case and audit captures) never brings it to the front: an app that activates switches the
screen to the desktop its window sits on, launch after launch. Screenshots come from the page,
so they need no window on screen. `quiet-launch.mjs` runs them on a copy of the Electron bundle marked as a background
app (`LSUIElement`, ad-hoc signed, built once under `$TMPDIR/surco-background-electron-*`),
because an app is activated at launch before any of its code runs, and through
`background-entry.mjs`, which never shows the window and answers "is a window focused" with
yes, as in a real session. The refocus step of the responsiveness gate fires the window's own
blur and focus events instead of taking the focus. `SURCO_TEST_FOREGROUND=1` launches the app
as before.

**Its home is never yours.** Electron on macOS ignores `HOME`: `app.getPath('home')` is the home
of whoever runs the script, and Surco listed their Serato library from it. `quietLaunch` makes an
empty home under `$TMPDIR/surco-home-*`, gone when the script ends, and `background-entry.mjs`
sets the home and every folder of the user in it before Surco loads, also with
`SURCO_TEST_FOREGROUND=1`. If one still points elsewhere the app stops with
`[quiet launch] … still points at …`. Do not set `HOME` after `...quiet.env`; what a scene needs
in the home goes in `quiet.env.HOME`. Two things stay outside it: the profile, which is what
`--user-data-dir` says, and `/Volumes`, where Surco looks for libraries on each mounted disk.

## Layout audit

`ui-audit.mjs` opens the built app in the eight languages and two window sizes, walks the
settings, the editor, the comparison, the filters, the menus, the dialogs and the player, and
fails if a label, heading, value or button takes two lines, or if a surface could not be opened.
It takes about 3 minutes per window size. Run it after touching texts or layout, and before a
release:

```bash
cd apps/desktop/.claude/skills/run-desktop && lockf /tmp/surco-heavy.lock node ui-audit.mjs
```

`AUDIT_LANGS=de,ja` and `AUDIT_SIZES=1080x620` narrow it, `AUDIT_FX=<folder>` keeps the made
tracks between runs and `AUDIT_SHOTS=1` saves every surface to `/tmp/surco-ui-audit`.

## Responsiveness gate

`responsiveness.mjs` times this tree against the last tag (`--baseline <tag>` to pick another),
building the tag once in `.claude/worktrees/gate-baseline-<tag>`. Both run the same steps on a
rekordbox collection with 150 intelligent playlists and a Traktor collection with a
180-playlist sessions folder: open the tab, open a big list, come back to the window twice (one
step, since which return pays a re-read varies from run to run), select a track. Engine DJ,
VirtualDJ and Serato run on a 13,280-track library each (built once under `$TMPDIR/surco-gate-*`
from the rekordbox soak fixture; the Engine DJ one is a clone of this Mac's own Engine Library, so
it needs one): open the tab, open the big list, select a track, select every track. `--only
engine,serato` runs just the programs named. For each step it
keeps the median of `--runs` (3), with background analysis and cue learning off so they cannot land inside one step at random, and fails when the click answers or the main process blocks more
than 1.5x the baseline and 500 ms more, above 1 s: it is there to catch freezes, and a step that
went from 50 to 500 ms passes it. Measured
15/11/2026: v1.35.0 against v1.34.3 fails on opening rekordbox and Traktor, the freeze users
hit while the memory soak passed.

## Run (human path)

`electron-vite dev` opens a live window with HMR. Useful for hand-testing, useless for
automated capture (it blocks and needs a human). Run it from `apps/desktop` with the
repo-root `node_modules/.bin` on `PATH` (same as the build line), then Ctrl-C.

## Direct invocation (internals)

Most main-process logic (ffmpeg, tags, waveform, tempo, key, loudness…) is pure and
covered by colocated `*.test.ts`. For a PR that touches one of those, skip the GUI and run
its test directly via the vitest binary (avoids the install prehook):

```bash
# vitest is hoisted to the repo root, so call it by its root path:
cd apps/desktop && node ../../node_modules/vitest/vitest.mjs run src/main/<file>.test.ts
# whole suite:
cd apps/desktop && node ../../node_modules/vitest/vitest.mjs run
```

Renderer components (e.g. `src/renderer/src/components/Player.tsx`) likewise have
`*.test.tsx` under jsdom — same runner.

## Gotchas

- **Two `out/` dirs are confusing.** `electron-vite build`'s log prints `../../out/...`
  (relative to an internal cwd) but the real output is `apps/desktop/out/`, which is what
  `package.json` `main` and the driver point at.
- **Electron resolves from the repo root, not the app.** `apps/desktop/node_modules/electron`
  has no binary (build scripts are ignored there); `require('electron')` from the skill dir
  would throw "Electron failed to install correctly." The driver builds a `require` based at
  the repo root to get the hoisted binary.
- **The smoke player opens in the slim (no-waveform) layout** — the volume slider lives there
  too (speaker icon + range + `%`). The other layout floats the same pill over the waveform and
  fades it in on hover; the player's own waveform toggle (`[data-testid="player-waveform"]`) is
  inside the player card, next to the transport buttons. Click it *after* `play` to flip layouts —
  not before the card exists.
- **The synthetic tone DOES analyze:** the Audio Quality panel grades it "Good quality" with a
  ~20 kHz cutoff and real loudness numbers once that section is open. (A first screenshot taken
  before the panel finishes may briefly read "Could not analyze the audio" — that's the analysis
  still running, not a failure.)
- **The driven app's userData persists ACROSS sessions.** It lives in
  `~/Library/Application Support/Electron/` (the bare Electron binary's default), so
  two things survive from past driver runs and will lie to you:
  - `analysis-cache/`: a warm entry only exercises the CACHED route to the renderer.
    A real regression once dropped fields on the fresh route only, and driver checks
    passed because the entry was already cached. When verifying NEW analysis UI,
    delete `analysis-cache/` first (or use a file never analysed) so the FIRST
    analysis is what you see.
  - `settings.json`: toggles flipped by past sessions (inline explanations, output
    policies) gate what renders. If a feature "doesn't show", read this file before
    debugging code.
- **Capturing for `/guia`?** The published set is 1440x867: run `win 1440 867` right
  after `launch`, and `park` before every `ss` or the hovered row covers its own title
  with the play button. The settings tabs are `role="tab"`, so `clicktext` never matches
  them and fails *silently* — address them by testid (`settings-tab-conversion` is
  the "Formato y procesado" row; `settings-subtab-destination` is its "Destino" tab, picked
  after opening the `settings-tab-naming` row), or two sections end up with the same picture.
  Shoot the onboarding wizard LAST: it needs `hasSeenOnboarding:false`, which otherwise
  covers every later screen.
- **A fresh temporary profile writes to your real audio files.** It sees the real Apple Music
  library and starts copying Music's Grouping into the audio files (`groupingFillEnabled` in
  `src/main/musicGroupingFill.ts`), NAS included. It also opens the rekordbox collection they
  play from. Write every profile with `testProfile(ud, settings)` from `test-profile.mjs`, which
  hides Music and points rekordbox at a file that does not exist. A test fails if a script here
  writes its own `settings.json`.
- **A running rekordbox blocks every write, even to a clone.** Surco asks to quit rekordbox
  whenever `pgrep -x rekordbox` finds it, whatever `rekordboxDbPath` points at, so a scene
  that writes to the clone waits on that question. `fake-bin/pgrep` answers "not running" for
  that name, whatever flags come first, and hands every other call to `/usr/bin/pgrep`;
  `guide-shots.mjs` puts it first on `PATH` for the session scene's launch only. Never answer
  "Apply now" instead: it quits the real rekordbox.
- **A native dialog in a quiet launch is answered or stops the app.** Over the hidden window
  nobody can answer it, so the step awaiting it used to wait forever with no error.
  `background-entry.mjs` answers a notice (`showMessageBox` with no buttons or one) with its
  only button and logs `[quiet launch] native dialog answered: …`; a real question (two or
  more buttons) and every open or save dialog exit the app after logging
  `[quiet launch] native dialog refused: <call> "<message>"`. `quietLaunch` brings those
  lines to the script's own stderr, even when the refusal is what ends the script. A script
  that expects a question answers it itself after the launch, as the soaks do with
  `dialog.showMessageBox = async () => ({ response: 0 })`, and its stub wins. Quiet launch
  is macOS only: elsewhere, and with `SURCO_TEST_FOREGROUND=1`, the window shows and its
  dialogs are real.
- **The player card hides its pills until hovered.** The driver hovers before screenshotting;
  in the REPL, `eval` a `.hover()` or just screenshot right after a `click` that left the
  pointer on the card.

## Troubleshooting

- `Build missing: .../out/main/index.js` → run the Build step.
- `Cannot find module 'playwright-core'` → run the Setup `npm install` in the skill dir.
- `pnpm install ... ERR_PNPM_IGNORED_BUILDS` when running `pnpm build`/`pnpm test` → call the
  binary directly (the `electron-vite` build line, or `../../node_modules/vitest/vitest.mjs`)
  instead of the pnpm script.
- Player never appears (`waitForSelector ... player` times out) → the track row didn't load;
  check the tone WAV exists and that `open-files` reached the window (`eval` the row count:
  `document.querySelectorAll('[data-testid=track-row]').length`).
