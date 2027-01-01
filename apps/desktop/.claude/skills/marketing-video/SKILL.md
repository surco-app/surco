---
name: marketing-video
description: Record narrated marketing videos of Surco use cases (screen recording of the real app + Spanish voice-over + subtitles + zoom + end card). Use when asked to make, redo or add a demo/marketing video of a Surco scenario.
---

Each video drives the **built** app with Playwright's `_electron` (same approach as
`run-desktop`), records it with CDP `Page.startScreencast`, voices a script with Chatterbox (or macOS
`say`), and assembles a 1920x1080 MP4 with ffmpeg.

All paths below are relative to this skill's directory.

## Run

```bash
node video.mjs <case>                # prepare (first time), voice, record, build
node video.mjs <case> --prepare      # rebuild the input fixtures first
node video.mjs <case> --build-only   # re-assemble from the last recording
```

Cases live in `cases/<case>/`: `apple-music`, `calidad`, `titulos`, `carpeta`, `cues`, `duplicados`.
The MP4 lands in `$SURCO_VIDEO_DIR/out/surco-<case>.mp4`.

| Variable | Default | Meaning |
|---|---|---|
| `SURCO_VIDEO_DIR` | `$TMPDIR/surco-video` | Work dir: fixtures, frames, voice, output |
| `SURCO_VIDEO_MUSIC` | `/Volumes/Public/Music/Media.localized/Music` | Library the fixtures are copied from (the NAS must be mounted) |
| `SURCO_VIDEO_VOICE` | `chatterbox` | `chatterbox`, or a `say` voice such as `Mónica` |
| `SURCO_VIDEO_VOICE_SAMPLE` | none | A clip of about 10 s that Chatterbox speaks like |

Prerequisites: the app built in `apps/desktop/out/` (the main checkout's build is used
when the current tree has none) and `playwright-core` installed in `run-desktop`.

## Setup of the voice

The voice is Chatterbox Multilingual (MIT), run on this Mac with no account and nothing
sent out. It lives in a git-ignored `.venv` here, about 3 GB with its models:

```bash
uv venv -p 3.11 .venv && uv pip install -p .venv/bin/python chatterbox-tts "setuptools<81" mlx-whisper
```

`voice.py` voices every line of a case with one model load, 15 s or so a line on an M4.
Chatterbox samples each take at random, and a take now and then misreads a word or
babbles on after the line, so Whisper hears every take and up to six are tried until
one reads at least 90 % like `say` or `sub`; the closest is kept and printed with its
score. Seeds are fixed, so voicing a case again gives the same takes. Whisper invents
text over silence, so do not read its transcript of a whole video's end card.

## The picture of the app

`node hero.mjs [--lang es,en]` takes the picture of the whole window that the READMEs show and
that the site hands search engines, in every app language: the folder `SURCO_HERO_DIR` (default
`/Volumes/Public/Musica/FLAC/bases buenas`) opened, one track picked and its Discogs match
applied. It writes `apps/web/public/hero-app-<lang>.webp` and saves nothing else.

## A case

- `lines.json`: one entry per step. `say` is what the voice reads (spell it
  phonetically: "guav", "aif", "emepetrés", "créit"; Chatterbox reads "creit" as
  "great"); `sub` is the subtitle with the real text.
- `prepare.mjs`: builds the input files under the work dir. Commercial tracks are
  copied from the library at record time and are never committed.
- `record.mjs`: opens a `session(name, settings)` and runs `step(id, fn)` per line.
  Each step waits for its line's duration, so the voice paces the recording.
  Helpers: `clickOn`/`glide`/`glideTo` move a painted cursor (Playwright draws none),
  `key` shows a keycap, `zoomAt(cx, cy, scale)`/`unzoom()` record a camera move in
  CSS pixels of the 1440x810 window.

Zoom events are stored in `timeline.json`, so a framing can be fixed by editing that
file and running `--build-only` without recording again.

## The reel

`vinilo` is a vertical cut for Instagram (1080x1920, no voice), not a narrated case:

```bash
node cases/vinilo/record.mjs   # the take of the count
node cases/vinilo/reel.mjs     # ~/Desktop/surco-etiqueta-vinilo-reel.mp4, or the path given
```

`count.mjs` holds the keys and the tempo. `reel.html` is drawn frame by frame in Brave as a
function of time, and every key of the take is moved onto its beat, so the cuts fall on the music
put over it. `REEL_STILLS=1.5,8.5` renders only those seconds, to check a framing.

## What each case touches

Every session uses a throwaway `--user-data-dir`, deleted on exit, and launches the app
quietly (`run-desktop/quiet-launch.mjs`): the window is never shown or focused, and the
screencast still records it.

- `apple-music` **adds a track to the real Apple Music library**. Remove the entry
  (and the file Music copied into its media folder) afterwards.
- `carpeta` reads `discogsToken` from the real Surco settings: auto-match needs it,
  and without it Discogs throttles after a few takes. The token only lives in the
  throwaway profile.
- `cues` copies `~/Library/Pioneer/rekordbox/master.db` and one track's ANLZ into the
  work dir, clears that track's cues, renames playlist `1096465097` to "Himnos" and
  hides playlists named after gigs, all in the copy. The real collection is only read.
- `duplicados` builds a DJ folder (three tracks with a worse MP3 copy) and a Serato library
  under its own home, which the session hands the app with `app.setPath('home')`, so the
  take reads that Serato library and never `~/Music/_Serato_`. Its `bin/osascript` answers
  empty, so the real Apple Music is never asked. The removed MP3s go to the real Trash.
- `calidad`'s `prepare.mjs` runs the app for 90 s to warm the analysis cache, so the
  verdicts appear at once in the take.

## Gotchas

- Discogs opens the suggested release on its own; clicking it folds it.
- Find and replace stays open after replacing; close it with `find-replace-cancel`.
- The cue section only exists with a rekordbox playlist open. Accept the proposal with
  a click (Enter needs focus there), then the arrows move between cues.
- Auto-match is not deterministic between takes: do not narrate an outcome that only
  some takes show.
