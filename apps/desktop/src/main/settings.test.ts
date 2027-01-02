import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// settings.ts persists to app.getPath('userData')/settings.json, so point Electron
// at a throwaway temp dir and exercise the real read/merge/write round-trip.
vi.mock('electron', () => {
  const { mkdtempSync } = require('node:fs')
  const { tmpdir } = require('node:os')
  const { join } = require('node:path')
  const dir = mkdtempSync(join(tmpdir(), 'surco-settings-'))
  return { app: { getPath: () => dir } }
})

// Pass-through fs that records where writeFileSync lands, so the atomicity test can
// assert the live settings.json is never written in place — and counts settings reads,
// which is how the memo tests tell a cached answer from a fresh round trip to disk.
const { writeTargets, readTargets } = vi.hoisted(() => ({
  writeTargets: [] as string[],
  readTargets: [] as string[],
}))
vi.mock('node:fs', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:fs')>()
  const writeFileSync: typeof real.writeFileSync = (path, data, opts) => {
    writeTargets.push(String(path))
    return real.writeFileSync(path, data, opts)
  }
  // Cast rather than typed: readFileSync is overloaded, and a single arrow can satisfy
  // none of its signatures — the passthrough forwards whatever it was given.
  const readFileSync = ((path: unknown, opts: unknown) => {
    readTargets.push(String(path))
    return (real.readFileSync as (p: unknown, o: unknown) => unknown)(path, opts)
  }) as typeof real.readFileSync
  return { ...real, writeFileSync, readFileSync }
})

import {
  chmodSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { app } from 'electron'
import {
  activeCueFlow,
  BUNDLED_FLOWS,
  CALLS_ONLY,
  type CueFlow,
  MIX_IN,
  MIX_IN_32,
  MY_FLOW,
  ONE_AT_32,
} from '../shared/cueFlows'
import { DEFAULT_PRINTER } from '../shared/labelPrinters'
import type { Settings } from '../shared/types'
import {
  configDirHasSettings,
  defaults,
  getConfigDir,
  getSettings,
  LOCAL_KEYS,
  migrateBackupLimits,
  migrateBackupPolicy,
  migrateFindReplaceKey,
  migrateImportFields,
  migrateMixInBars,
  migrateOtherTagsLast,
  migrateProviderDefaults,
  recordConversion,
  recordDonationOpened,
  recordStat,
  replaceSettings,
  runMigrations,
  sanitizeSettingsPatch,
  saveSettings,
  setConfigDir,
  settingsForRenderer,
  settingsPatchEffects,
} from './settings'

afterAll(() => rmSync(app.getPath('userData'), { recursive: true, force: true }))

describe('defaults for a fresh install', () => {
  // Quality analysis (spotting fakes and transcodes) is Surco's signature read, but a
  // new user won't find the toggle. Analyzing on import surfaces it the first time a
  // track lands, instead of hiding the app's best feature behind an off switch.
  it('analyzes audio quality on import out of the box', () => {
    expect(defaults.autoAnalyze).toBe(true)
  })

  // A fresh install searches every source so a DJ reaches pressings (Discogs),
  // self-released / Bandcamp-exclusive material, Deezer's commercial catalog and
  // MusicBrainz' open one in one query, without first knowing any of them is an opt-in
  // under Settings.
  it('searches Discogs, Bandcamp, Deezer, MusicBrainz and Apple Music by default, leaving Beatport off since it needs an account', () => {
    expect(defaults.searchProviders).toEqual([
      'discogs',
      'bandcamp',
      'deezer',
      'musicbrainz',
      'itunes',
    ])
  })

  // Originals exist to undo a conversion you just noticed went wrong, which is a
  // same-session or next-day realisation, not a month-later one. A month of copies
  // of every rewritten file is disk the user never asked to spend on a safety net
  // they had already stopped needing.
  it('keeps originals for a week, not a month', () => {
    expect(defaults.backupRetentionDays).toBe(7)
  })

  // Removing a DJ's source file is destructive enough to need an explicit opt-in, so a
  // fresh install never does it.
  it('leaves the source file where it is after the output is checked', () => {
    expect(defaults.removeSourceAfterOutput).toBe(false)
  })

  // A week of copies from the conversions that re-encode fits in a couple of gigabytes;
  // ten was room for a whole crate of AIFFs, disk the user saw spent on nothing.
  it('caps originals at 2 GB, not 10', () => {
    expect(defaults.backupMaxGb).toBe(2)
  })

  // A copy of the whole file for every tag edit filled a DJ's disk past the 10 GB cap:
  // the audio in those passes through untouched, so the copy guards almost nothing. A
  // re-encode is where the original samples can be lost, and that is what stays covered.
  it('keeps a copy only when the conversion re-encodes the audio', () => {
    expect(defaults.backupPolicy).toBe('audioChanges')
  })

  // A pool MP3 turned into a lossless file comes out four times bigger with not one sample
  // better: measured on a real download, 17 MB became a 75 MB AIFF. A new DJ downloading
  // MP3s would fill the disk before finding the switch, so lossy sources keep their format.
  // The wizard opened with Apple Music ticked on a Mac, so a rekordbox DJ who clicked
  // through had every conversion imported into a library they never asked for.
  it('sends conversions to the output folder rather than into Apple Music', () => {
    expect(defaults.addToAppleMusic).toBe(false)
  })

  // The lanes over the decks are what the player has always shown; hiding them is the DJ's choice.
  it('keeps the stacked waves over the decks on a fresh install', () => {
    expect(defaults.showStackedWaves).toBe(true)
  })

  it('keeps MP3 and M4A sources in their format', () => {
    expect(defaults.keepMp3Sources).toBe(true)
  })

  // Both stage edits on every track that loads, so a user who never asked for them must not
  // find their tags changed.
  it('leaves the load-time clean-ups off', () => {
    expect(defaults.autoCleanSpacing).toBe(false)
    expect(defaults.autoCleanCase).toBe(false)
  })

  // Approved on 17/12: a start cue, then the mix-in cue and the CALL of each drop.
  it('starts on Entrada y drop', () => {
    expect(defaults.activeCueFlow).toBe('entrada-y-drop')
  })
})

describe('Serato defaults', () => {
  it('keeps Serato off like Engine DJ, since writing into a library the user cannot rebuild is opted into', () => {
    expect(defaults).toMatchObject({
      addToSerato: false,
      syncSerato: false,
      seratoPlaylistsFieldOffered: false,
    })
  })
})

describe('the way a DJ counts a record', () => {
  // The other computer has its own printer on the desk, or no Bluetooth at all.
  it('does not take the printers of one computer to another', () => {
    expect(LOCAL_KEYS).toContain('labelPrinters')
    expect(LOCAL_KEYS).toContain('labelPrinter')
    const desk = { labelPrinters: [DEFAULT_PRINTER], labelPrinter: DEFAULT_PRINTER.id }
    saveSettings(desk)
    replaceSettings({
      labelPrinters: [{ ...DEFAULT_PRINTER, id: 'B21-G1' }],
      labelPrinter: 'B21-G1',
    })
    expect(getSettings()).toMatchObject(desk)
  })

  // The mixer is on one desk, and its id means nothing on another computer.
  it('does not take the input it records from to another computer', () => {
    expect(LOCAL_KEYS).toContain('recorderInput')
    saveSettings({ recorderInput: 'coreaudio:mixer' })
    saveSettings({ theme: 'dark' })
    replaceSettings({ recorderInput: 'wasapi:other' })
    expect(getSettings().recorderInput).toBe('coreaudio:mixer')
  })

  // A rate of the mixer on this desk, and a folder of this disk.
  it('does not take the options of the recorder to another computer', () => {
    expect(LOCAL_KEYS).toContain('recorderOptions')
    const recorderOptions = { onSound: true, rate: 96_000, folder: '/Volumes/Crates' }
    saveSettings({ recorderOptions })
    saveSettings({ theme: 'dark' })
    replaceSettings({ recorderOptions: { onSound: false, rate: 48_000, folder: 'D:\\Takes' } })
    expect(getSettings().recorderOptions).toEqual(recorderOptions)
  })

  it('takes each option of the recorder only as what it is', () => {
    saveSettings({
      recorderOptions: { onSound: 'yes', rate: '96', folder: 3 },
    } as unknown as Partial<Settings>)
    expect(getSettings().recorderOptions).toEqual({ onSound: false, rate: null, folder: null })
    saveSettings({ recorderOptions: 'none' } as unknown as Partial<Settings>)
    expect(getSettings().recorderOptions).toBeUndefined()
  })

  // A settings.json edited by hand, or written by a version that kept something else there.
  it('takes no input that is not an id', () => {
    saveSettings({ recorderInput: 3 } as unknown as Partial<Settings>)
    expect(getSettings().recorderInput).toBeUndefined()
  })

  it('is still there the next time Surco opens', () => {
    const parts = [
      { key: 'I', name: 'Intro' },
      { key: '↓', name: 'Break' },
    ]
    const rows = [{ part: 'Intro', beats: 64 }]
    const own = { first: 'part', by: 'key', between: ':', lines: false, separator: ' / ' } as const
    const kept = {
      vinylParts: parts,
      vinylBlock: 32,
      vinylLastCount: rows,
      vinylFormat: 'own',
      vinylOwnFormat: own,
      labelPrinters: [{ ...DEFAULT_PRINTER, size: { across: 40, along: 30 } }],
      labelPrinter: 'B1-',
      labelCopies: 2,
      vinylFit: true,
      labelFont: { family: 'Futura', size: 14, bold: true, spacing: 0 },
    } satisfies Partial<Settings>
    saveSettings(kept)
    saveSettings({ theme: 'dark' })
    expect(
      JSON.parse(readFileSync(join(app.getPath('userData'), 'settings.json'), 'utf8')),
    ).toMatchObject(kept)
    expect(getSettings()).toMatchObject(kept)
  })
})

describe('the update channel default', () => {
  // Nobody who has not asked for betas should ever be offered one.
  it('is stable on a fresh install', () => {
    expect(getSettings().betaUpdates).toBe(false)
  })

  // Turning updates off is an explicit choice of someone staying on a version; everyone
  // else keeps receiving fixes without having to find a setting first.
  it('updates on its own on a fresh install', () => {
    expect(getSettings().autoUpdates).toBe(true)
  })
})

describe('the Suenan parecido settings', () => {
  // Off until the user opts in: turning it on starts a model download, so it can never be a surprise.
  it('start off on a fresh install', () => {
    expect(getSettings().similarSound).toBe(false)
  })

  // The engine and the embeddings live on this machine; syncing the switch would start a
  // download on another Mac without asking.
  it('stay on this machine', () => {
    expect(LOCAL_KEYS).toContain('similarSound')
  })

  // Settings written by a build without the feature must keep loading.
  it('load as false from a settings file written before they existed', () => {
    writeFileSync(
      join(app.getPath('userData'), 'settings.json'),
      JSON.stringify({ autoUpdates: false }),
    )
    expect(getSettings().similarSound).toBe(false)
  })
})

describe('recordConversion', () => {
  // The Stats tab is only as honest as this counter: each completed conversion
  // must bump the persisted total by exactly one and survive a reload.
  it('increments the persisted conversion count by one each time', () => {
    expect(getSettings().conversionCount).toBe(0)
    recordConversion()
    recordConversion()
    expect(getSettings().conversionCount).toBe(2)
  })

  // The donate ask waits a week from the first conversion, so it is stamped once and the
  // conversions after it never move it.
  it('stamps the first conversion once and keeps it', () => {
    saveSettings({ firstConversionAt: '' })
    recordConversion()
    const first = getSettings().firstConversionAt ?? ''
    expect(Number.isNaN(Date.parse(first))).toBe(false)
    saveSettings({ firstConversionAt: '2026-01-01T00:00:00.000Z' })
    recordConversion()
    expect(getSettings().firstConversionAt).toBe('2026-01-01T00:00:00.000Z')
  })
})

describe('recordDonationOpened', () => {
  // Someone who went to donate must not be asked again, and a settings window left open
  // since before must not write the old empty date back over it.
  it('stamps the visit and keeps the window from erasing it', () => {
    recordDonationOpened()
    expect(Number.isNaN(Date.parse(getSettings().donationOpenedAt ?? ''))).toBe(false)
    expect(sanitizeSettingsPatch({ donationOpenedAt: '' })).toEqual({})
  })
})

// getSettings is reached from 27 places in main, several of them per-track: every
// finished conversion runs recordConversion, which reads, then calls saveSettings,
// which reads again before writing. Each read is existsSync + readFileSync + parse —
// and twice that with a synced config folder, whose whole point is to live in iCloud
// or Dropbox. On local disk the cost is nothing (measured at 0.018 ms a call), but on
// a synced folder those are network round trips on the thread that paints, and a
// 300-track batch pays them 300 times over.
describe('getSettings caching', () => {
  it('does not re-read the file when nothing has changed', () => {
    getSettings()
    const afterFirst = readTargets.length

    getSettings()
    getSettings()

    expect(readTargets.length).toBe(afterFirst)
  })

  // The cache must never be the reason a setting looks stale: every write path drops it.
  it('sees a value written through saveSettings', () => {
    saveSettings({ theme: 'dark' })
    expect(getSettings().theme).toBe('dark')
    saveSettings({ theme: 'light' })
    expect(getSettings().theme).toBe('light')
  })

  // The test above passes on mtime alone here — APFS stamps in nanoseconds, so any
  // write moves it. Not every filesystem does: a one-second resolution (some network
  // volumes, FAT) leaves two writes in the same second indistinguishable, and the cache
  // would serve the first one back. Freezing the stamp to what it was models that, and
  // is what makes the write-path invalidation load-bearing rather than incidental.
  it('sees a written value even when the filesystem stamp does not move', () => {
    const path = join(app.getPath('userData'), 'settings.json')
    saveSettings({ titleFormat: 'first' })
    // Seconds, not a Date: utimesSync truncates a Date to whole milliseconds, which on
    // APFS is itself a change (its stamps carry a sub-millisecond fraction) and would
    // drop the cache for the very reason this test exists to rule out.
    const st = statSync(path)
    const frozen = st.mtimeMs / 1000
    expect(getSettings().titleFormat).toBe('first')

    saveSettings({ titleFormat: 'second' })
    utimesSync(path, frozen, frozen)

    expect(getSettings().titleFormat).toBe('second')
  })

  it('sees the tallies a conversion bumps', () => {
    const before = getSettings().conversionCount
    recordConversion()
    expect(getSettings().conversionCount).toBe(before + 1)
  })

  // Pointing at a folder that already holds a settings.json adopts it wholesale — a
  // second Mac joining an existing sync folder. Nothing is written to that file, so
  // only the pointer's own write drops the cache; without it the adopted preferences
  // would be invisible until something else happened to invalidate.
  it('adopts the settings of a folder it is pointed at', () => {
    const dir = mkdtempSync(join(tmpdir(), 'surco-adopt-'))
    writeFileSync(join(dir, 'settings.json'), JSON.stringify({ filenameFormat: '{album}' }))
    // Read once first, so there is a cache entry that could go stale.
    expect(getSettings().filenameFormat).not.toBe('{album}')

    setConfigDir(dir)

    expect(getSettings().filenameFormat).toBe('{album}')
    setConfigDir(null)
    rmSync(dir, { recursive: true, force: true })
  })

  it('tells a folder that holds a Surco configuration from one that does not', () => {
    const empty = mkdtempSync(join(tmpdir(), 'surco-empty-'))
    const full = mkdtempSync(join(tmpdir(), 'surco-full-'))
    writeFileSync(join(full, 'settings.json'), '{}')

    expect(configDirHasSettings(empty)).toBe(false)
    expect(configDirHasSettings(full)).toBe(true)

    rmSync(empty, { recursive: true, force: true })
    rmSync(full, { recursive: true, force: true })
  })

  // A settings.json edited by hand (or landed from the sync folder while the app is
  // open) is outside every write path, so the mtime is what tells the cache to let go.
  it('picks up a file changed behind its back', () => {
    const first = getSettings()
    expect(first.filenameFormat).not.toBe('{artist}')
    const path = join(app.getPath('userData'), 'settings.json')
    const raw = JSON.parse(readFileSync(path, 'utf-8'))
    // The mtime has one-second resolution on some filesystems, so the write has to
    // land in a different second for the staleness check to be honest.
    const future = new Date(Date.now() + 2000)
    writeFileSync(path, JSON.stringify({ ...raw, filenameFormat: '{artist}' }))
    utimesSync(path, future, future)

    expect(getSettings().filenameFormat).toBe('{artist}')
  })
})

describe('recordStat', () => {
  // The lifetime tallies feed the same Stats tab: each bump must persist, respect
  // the batch size (a 30-file drop is one call), and leave the other counters alone.
  it('increments one counter by the given amount without touching the rest', () => {
    expect(getSettings().stats.imported).toBe(0)
    recordStat('imported', 30)
    recordStat('listened')
    expect(getSettings().stats.imported).toBe(30)
    expect(getSettings().stats.listened).toBe(1)
    expect(getSettings().stats.analyzed).toBe(0)
  })

  // The channel is exposed to the renderer, so a malformed amount must be dropped
  // rather than corrupt the persisted tally into NaN or wind it backwards.
  it('ignores non-positive and non-finite amounts', () => {
    const before = getSettings().stats.listened
    recordStat('listened', 0)
    recordStat('listened', -5)
    recordStat('listened', Number.NaN)
    expect(getSettings().stats.listened).toBe(before)
  })
})

describe('sanitizeSettingsPatch', () => {
  it('a renderer save carrying an empty password leaves the stored one intact', () => {
    saveSettings({ beatportUsername: 'dj', beatportPassword: 'ENCRYPTED' })
    saveSettings(
      sanitizeSettingsPatch({ theme: 'dark', beatportUsername: '', beatportPassword: '' }),
    )
    expect(getSettings().beatportUsername).toBe('dj')
    expect(getSettings().beatportPassword).toBe('ENCRYPTED')
  })

  it('settingsForRenderer never hands the encrypted password to the renderer', () => {
    saveSettings({ beatportUsername: 'dj', beatportPassword: 'ENCRYPTED' })
    const shown = settingsForRenderer(getSettings())
    expect(shown.beatportPassword).toBe('')
    expect(shown.beatportUsername).toBe('dj')
  })

  // stats and conversionCount are internal tallies bumped only by recordStat /
  // recordConversion — no legitimate renderer caller patches them through
  // settings:set. Left unguarded, that channel would let a compromised renderer
  // (or a bug) overwrite them directly, bypassing recordStat's own validation
  // (its NaN/negative guard) and the allowlist stats:record already enforces.
  it('drops stats and conversionCount from a patch', () => {
    const forgedStats = {
      imported: 999,
      listened: 999,
      analyzed: 999,
      discogsMatches: 999,
      bandcampMatches: 999,
      deezerMatches: 999,
      beatportMatches: 999,
      musicbrainzMatches: 999,
      itunesMatches: 999,
    }
    expect(
      sanitizeSettingsPatch({ theme: 'dark', stats: forgedStats, conversionCount: 999 }),
    ).toEqual({ theme: 'dark' })
  })

  // commandUsage IS a legitimate renderer patch (the command palette bumps it on
  // every run), so it must survive untouched.
  it('keeps every other field, including commandUsage', () => {
    const patch = { theme: 'dark' as const, commandUsage: { add: 3 } }
    expect(sanitizeSettingsPatch(patch)).toEqual(patch)
  })

  it('is a no-op on a patch with nothing to strip', () => {
    const patch = { theme: 'light' as const }
    expect(sanitizeSettingsPatch(patch)).toEqual(patch)
  })
})

describe('nested settings from an older install', () => {
  const localFile = (): string => join(app.getPath('userData'), 'settings.json')

  // getSettings' merge is `{ ...defaults, ...local }` — shallow at the top level.
  // A settings.json written by an older Surco that predates a new stats key has an
  // object present under "stats", just missing that one field, so the shallow merge
  // takes the whole (incomplete) local object instead of filling the gap from
  // defaults. cur.stats[newKey] then reads undefined, and recordStat's
  // `cur.stats[key] + n` corrupts it to NaN — which JSON.stringifies to null,
  // permanently bricking that counter for the user on the very next read.
  it('fills a stats key an older settings.json never wrote, instead of leaving it undefined', () => {
    writeFileSync(localFile(), JSON.stringify({ stats: { imported: 5, listened: 2, analyzed: 1 } }))
    expect(getSettings().stats.discogsMatches).toBe(0)
    expect(getSettings().stats.bandcampMatches).toBe(0)
    expect(getSettings().stats.imported).toBe(5)
  })

  it('reads an empty output folder as the default one, since an empty folder sends conversions to the working directory and rekordbox gets a path with no folder', () => {
    writeFileSync(localFile(), JSON.stringify({ outputDir: '' }))
    expect(getSettings().outputDir).toBe(defaults.outputDir)
    expect(defaults.outputDir).not.toBe('')
  })

  it('starts with no headphones output, so the mixer is the one it always was', () => {
    expect(getSettings().headphones).toBeNull()
  })

  it('saves choosing no headphones over a device chosen before', () => {
    saveSettings({ headphones: { kind: 'device', id: 'dev-2', label: 'Booth phones' } })
    saveSettings({ headphones: null })
    expect(getSettings().headphones).toBeNull()
  })

  it.each([
    ['channels', { kind: 'channels' }],
    ['split', { kind: 'split' }],
    ['device', { kind: 'device', id: 'dev-2', label: 'Booth phones' }],
  ])('reads a stored %s output as it was saved', (_name, headphones) => {
    writeFileSync(localFile(), JSON.stringify({ headphones }))
    expect(getSettings().headphones).toEqual(headphones)
  })

  // Routing the cue to a shape nobody chose could play it through the room speakers.
  it.each([
    ['a string', 'channels'],
    ['an unknown kind', { kind: 'bluetooth' }],
    ['a device without an id', { kind: 'device', label: 'Booth phones' }],
    ['a device with an empty id', { kind: 'device', id: '', label: 'Booth phones' }],
    ['a device without a label', { kind: 'device', id: 'dev-2' }],
    ['an array', ['channels']],
    ['a number', 3],
  ])('reads %s as no headphones output', (_name, headphones) => {
    writeFileSync(localFile(), JSON.stringify({ headphones }))
    expect(getSettings().headphones).toBeNull()
  })

  it('fills deezerMatches for a stats object written before the Deezer source existed', () => {
    writeFileSync(
      localFile(),
      JSON.stringify({
        stats: { imported: 3, listened: 1, analyzed: 2, discogsMatches: 4, bandcampMatches: 1 },
      }),
    )
    expect(getSettings().stats.deezerMatches).toBe(0)
  })

  it('fills musicbrainzMatches for a stats object written before the MusicBrainz source existed', () => {
    writeFileSync(
      localFile(),
      JSON.stringify({ stats: { imported: 3, discogsMatches: 4, beatportMatches: 1 } }),
    )
    expect(getSettings().stats.musicbrainzMatches).toBe(0)
  })

  it('fills itunesMatches for a stats object written before the Apple Music source existed, so its first match does not turn the counter into NaN', () => {
    writeFileSync(
      localFile(),
      JSON.stringify({ stats: { imported: 3, discogsMatches: 4, musicbrainzMatches: 1 } }),
    )
    expect(getSettings().stats.itunesMatches).toBe(0)
  })

  it('recordStat never produces NaN for a key a stale settings.json omitted', () => {
    writeFileSync(localFile(), JSON.stringify({ stats: { imported: 5 } }))
    recordStat('bandcampMatches', 3)
    expect(getSettings().stats.bandcampMatches).toBe(3)
    expect(Number.isNaN(getSettings().stats.bandcampMatches)).toBe(false)
  })

  // normalize is the other fixed-shape nested object (targetLufs/truePeakDb/peakDb);
  // same shallow-merge exposure if a future field is added to it.
  // DC removal used to be a peak-mode-only option (peakRemoveDc). It now applies to both
  // modes as removeDcOffset, so a settings.json written before the move must carry the
  // user's choice forward — dropping it would silently stop centring the captures of
  // everyone who had it on.
  it('carries a peak-only DC removal choice forward to the shared setting', () => {
    writeFileSync(localFile(), JSON.stringify({ normalize: { mode: 'peak', peakRemoveDc: true } }))
    const normalize = getSettings().normalize
    expect(normalize.removeDcOffset).toBe(true)
    // The old field stays readable: peakChannelFilter still uses it for the combined
    // centre-and-scale expression that per-channel gains need.
    expect(normalize.peakRemoveDc).toBe(true)
  })

  // The migration must not invent a choice: a file that never had the option keeps it off.
  it('leaves DC removal off when the older file never set it', () => {
    writeFileSync(localFile(), JSON.stringify({ normalize: { mode: 'peak' } }))
    expect(getSettings().normalize.removeDcOffset).toBeUndefined()
  })

  it('fills a normalize field an older settings.json never wrote', () => {
    writeFileSync(localFile(), JSON.stringify({ normalize: { mode: 'peak' } }))
    const normalize = getSettings().normalize
    expect(normalize.mode).toBe('peak')
    expect(normalize.targetLufs).toBe(-14)
    expect(normalize.truePeakDb).toBe(-1)
    expect(normalize.peakDb).toBe(-1)
  })
})

// 'source' used to compact a proven 16-in-24 padding to true 16-bit, and it was
// also the default, so a stored 'source' means "I get the padding fixed" whether
// the user picked it or never touched it. Now that 'source' keeps the container
// it was given, leaving them on it would silently stop a fix they already had:
// they move to 'corrected', which is what their files were doing all along.
describe('bit depth from an install that predates Corrected', () => {
  const localFile = (): string => join(app.getPath('userData'), 'settings.json')

  it('moves a stored Same as source onto Corrected, so the padding fix survives the update', () => {
    writeFileSync(localFile(), JSON.stringify({ outputBitDepth: 'source' }))
    expect(getSettings().outputBitDepth).toBe('corrected')
  })

  it('keeps Same as source when it is picked after the move, so the choice is not undone on the next read', () => {
    writeFileSync(localFile(), JSON.stringify({ outputBitDepth: 'source' }))
    getSettings()
    saveSettings({ outputBitDepth: 'source' })
    expect(getSettings().outputBitDepth).toBe('source')
  })

  it('keeps Same as source picked on an install already moved to Corrected before the marker existed', () => {
    writeFileSync(localFile(), JSON.stringify({ outputBitDepth: 'corrected' }))
    saveSettings({ outputBitDepth: 'source' })
    expect(getSettings().outputBitDepth).toBe('source')
  })

  it('leaves a pinned depth alone', () => {
    writeFileSync(localFile(), JSON.stringify({ outputBitDepth: '24' }))
    expect(getSettings().outputBitDepth).toBe('24')
  })
})

describe('outputFormat from a synced settings.json', () => {
  const localFile = (): string => join(app.getPath('userData'), 'settings.json')

  // A Mac running an older Surco (or a rolled-back build) that predates 'source'
  // reads a synced outputFormat it doesn't recognize as an OutputFormat.
  // formatMatchesInput indexes INPUT_EXT by format and crashes on an unknown key;
  // if any path dodges that crash, ffmpeg.ts's format chain falls through to an
  // unconditional AIFF, silently re-encoding the user's MP3/WAV/FLAC files. Reading
  // an unrecognized value must fall back to the safe default instead of reaching
  // the conversion pipeline at all.
  it.each(['ogg', 'source-x', null, 42])(
    'falls back to aiff for an unrecognized stored value (%s)',
    (bogus) => {
      writeFileSync(localFile(), JSON.stringify({ outputFormat: bogus }))
      expect(getSettings().outputFormat).toBe('aiff')
    },
  )

  it('keeps a valid source value intact', () => {
    writeFileSync(localFile(), JSON.stringify({ outputFormat: 'source' }))
    expect(getSettings().outputFormat).toBe('source')
  })

  it.each(['aiff', 'alac', 'mp3', 'wav', 'flac'])('keeps a valid %s value intact', (format) => {
    writeFileSync(localFile(), JSON.stringify({ outputFormat: format }))
    expect(getSettings().outputFormat).toBe(format)
  })
})

describe('saveSettings atomicity', () => {
  // A crash or full disk mid-write must never truncate the live settings file:
  // getSettings' corrupt-file fallback would then silently reset every preference,
  // including the output folder and the Discogs token. The live settings.json may
  // only ever be replaced whole, never written in place.
  it('never writes the live settings.json in place', () => {
    writeTargets.length = 0
    saveSettings({ theme: 'dark' })
    expect(writeTargets.length).toBeGreaterThan(0)
    expect(writeTargets).not.toContain(join(app.getPath('userData'), 'settings.json'))
    expect(getSettings().theme).toBe('dark')
  })
})

describe('a settings file that exists but cannot be read', () => {
  const localFile = (): string => join(app.getPath('userData'), 'settings.json')
  const runStartupMigrations = (): void => {
    migrateProviderDefaults()
    migrateBackupPolicy()
    migrateBackupLimits()
    migrateMixInBars()
    migrateImportFields()
  }
  const wipe = (): void => {
    setConfigDir(null)
    for (const name of ['settings.json', 'settings.json.unreadable', 'config-dir.json'])
      rmSync(join(app.getPath('userData'), name), { force: true })
  }
  beforeEach(wipe)
  afterEach(wipe)

  it('keeps the unreadable bytes aside instead of overwriting them with defaults', () => {
    const truncated = '{"theme":"dark","discogsToken":"tok","filenameFormat":"{title}"'
    writeFileSync(localFile(), truncated)
    runStartupMigrations()
    expect(readFileSync(`${localFile()}.unreadable`, 'utf-8')).toBe(truncated)
  })

  it('never writes defaults into a synced folder whose file iCloud has evicted', () => {
    const dir = mkdtempSync(join(tmpdir(), 'surco-config-'))
    setConfigDir(dir)
    rmSync(join(dir, 'settings.json'))
    writeFileSync(join(dir, '.settings.json.icloud'), 'placeholder')
    runStartupMigrations()
    saveSettings({ theme: 'dark' })
    expect(() => statSync(join(dir, 'settings.json'))).toThrow()
  })
})

describe('the settings folder the renderer may move to', () => {
  it('is only one the folder dialog in main returned, or the default', () => {
    const source = readFileSync(join(__dirname, 'settingsFolderIpc.ts'), 'utf-8')
    const handler = source.slice(source.indexOf("ipcMain.handle('settings:setConfigDir'"))
    expect(handler.slice(0, 300)).toContain(
      "if (dir !== null && !pickedConfigDirs.has(dir)) throw errorWithKey('pathNotAllowed')",
    )
    const picker = source.slice(source.indexOf("ipcMain.handle('dialog:pickConfigDir'"))
    expect(picker.slice(0, 500)).toContain('pickedConfigDirs.add(')
  })
})

describe('configurable settings folder', () => {
  // Users point the settings folder at iCloud Drive/Dropbox to share preferences
  // across Macs; these tests pin down the contract that makes that safe.
  const syncedFile = (dir: string): string => join(dir, 'settings.json')
  const localFile = (): string => join(app.getPath('userData'), 'settings.json')
  const read = (path: string): Record<string, unknown> => JSON.parse(readFileSync(path, 'utf-8'))

  afterEach(() => setConfigDir(null))

  it('the Beatport account stays in the local file, never the synced folder', () => {
    const dir = mkdtempSync(join(tmpdir(), 'surco-config-'))
    setConfigDir(dir)
    saveSettings({ beatportUsername: 'dj', beatportPassword: 'ENCRYPTED' })
    expect(read(syncedFile(dir))).not.toHaveProperty('beatportUsername')
    expect(read(syncedFile(dir))).not.toHaveProperty('beatportPassword')
    expect(read(localFile()).beatportPassword).toBe('ENCRYPTED')
  })

  it('keeps the column proportions on this Mac, so a laptop drag does not reshape the desk screen', () => {
    const dir = mkdtempSync(join(tmpdir(), 'surco-config-'))
    setConfigDir(dir)
    saveSettings({ columnShares: { list: 0.3 } })
    expect(read(syncedFile(dir))).not.toHaveProperty('columnShares')
    expect(read(localFile()).columnShares).toEqual({ list: 0.3 })
    expect(getSettings().columnShares).toEqual({ list: 0.3 })
  })

  it('seeds the chosen folder with current prefs and reads/writes through it', () => {
    saveSettings({ keyNotation: 'musical' })
    const dir = mkdtempSync(join(tmpdir(), 'surco-config-'))
    setConfigDir(dir)
    expect(getConfigDir()).toBe(dir)
    expect(read(syncedFile(dir)).keyNotation).toBe('musical')
    saveSettings({ keyNotation: 'camelot' })
    expect(read(syncedFile(dir)).keyNotation).toBe('camelot')
    expect(getSettings().keyNotation).toBe('camelot')
  })

  // The pointer was written BEFORE the folder was seeded, with no rollback: if seeding
  // threw — a read-only volume, a full disk, an iCloud folder that is not there yet,
  // which is exactly the kind of place this setting points at — the pointer already
  // named a folder holding no settings.json. Every non-local key (theme, language,
  // filename format, visible fields, the Discogs token) then read back as its default,
  // silently, because getSettings merges an empty synced file over the defaults.
  it('keeps the current preferences when the chosen folder cannot be seeded', () => {
    saveSettings({ keyNotation: 'musical', filenameFormat: '{artist} — {title}' })
    const dir = mkdtempSync(join(tmpdir(), 'surco-readonly-'))
    // Refuse writes inside it, so seeding the synced file fails for a real reason.
    chmodSync(dir, 0o500)

    expect(() => setConfigDir(dir)).toThrow()

    // The settings the user had are still theirs, and the app is not pointed at a
    // folder it could not set up.
    expect(getSettings().keyNotation).toBe('musical')
    expect(getSettings().filenameFormat).toBe('{artist} — {title}')
    expect(getConfigDir()).toBeNull()
    chmodSync(dir, 0o700)
    rmSync(dir, { recursive: true, force: true })
  })

  // Machine-bound values (output path, onboarding, stats) make no sense shared
  // between Macs — they stay local. The Discogs token now syncs (identical on both
  // Macs, user accepts it in their own cloud), but autoMatch still syncs with it.
  // Reported after a run of regressions reaching users straight from a release: a tester
  // wants prereleases on the laptop he tries them on, and emphatically NOT on the machine
  // he plays gigs from. Same reason lastSeenChangelogVersion is local — each machine
  // updates on its own terms — so the channel must never travel through the synced file.
  it('keeps the beta channel on the machine that opted in', () => {
    const dir = mkdtempSync(join(tmpdir(), 'surco-config-'))
    setConfigDir(dir)
    saveSettings({ betaUpdates: true })
    expect(read(syncedFile(dir))).not.toHaveProperty('betaUpdates')
    expect(read(localFile()).betaUpdates).toBe(true)
    expect(getSettings().betaUpdates).toBe(true)
    rmSync(dir, { recursive: true, force: true })
  })

  // A device id only exists on the Mac that enumerated it.
  it('keeps the audio output device on this machine', () => {
    const dir = mkdtempSync(join(tmpdir(), 'surco-config-'))
    setConfigDir(dir)
    const device = { id: 'dev-1', label: 'Booth' }
    saveSettings({ audioOutput: device })
    expect(read(syncedFile(dir))).not.toHaveProperty('audioOutput')
    expect(read(localFile()).audioOutput).toEqual(device)
    expect(getSettings().audioOutput).toEqual(device)
    rmSync(dir, { recursive: true, force: true })
  })

  it('keeps the headphones output on this machine', () => {
    const dir = mkdtempSync(join(tmpdir(), 'surco-config-'))
    setConfigDir(dir)
    const phones = { kind: 'device' as const, id: 'dev-2', label: 'Booth phones' }
    saveSettings({ headphones: phones })
    expect(read(syncedFile(dir))).not.toHaveProperty('headphones')
    expect(read(localFile()).headphones).toEqual(phones)
    expect(getSettings().headphones).toEqual(phones)
    rmSync(dir, { recursive: true, force: true })
  })

  // Someone can freeze the machine they play gigs from and keep the laptop updating.
  it('keeps the automatic updates switch on this machine', () => {
    const dir = mkdtempSync(join(tmpdir(), 'surco-config-'))
    setConfigDir(dir)
    saveSettings({ autoUpdates: false })
    expect(read(syncedFile(dir))).not.toHaveProperty('autoUpdates')
    expect(read(localFile()).autoUpdates).toBe(false)
    expect(getSettings().autoUpdates).toBe(false)
    rmSync(dir, { recursive: true, force: true })
  })

  // A DJ who silenced the convert warnings must not see them again after a restart, and a
  // warning silenced on one machine says nothing about another.
  it('keeps the silenced convert warnings on this machine and off by default', () => {
    expect(defaults.silenceInPlaceWarning).toBe(false)
    expect(defaults.silenceLossyWarning).toBe(false)
    const dir = mkdtempSync(join(tmpdir(), 'surco-config-'))
    setConfigDir(dir)
    saveSettings({ silenceInPlaceWarning: true })
    expect(read(syncedFile(dir))).not.toHaveProperty('silenceInPlaceWarning')
    expect(read(localFile()).silenceInPlaceWarning).toBe(true)
    expect(getSettings().silenceInPlaceWarning).toBe(true)
    expect(getSettings().silenceLossyWarning).toBe(false)
    rmSync(dir, { recursive: true, force: true })
  })

  // The ignored groups name this Mac's Music library; on another Mac they mean nothing.
  it('keeps the ignored review groups on this machine', () => {
    const dir = mkdtempSync(join(tmpdir(), 'surco-config-'))
    setConfigDir(dir)
    saveSettings({ musicReviewIgnored: ['artist||case|djlara'] })
    expect(read(syncedFile(dir))).not.toHaveProperty('musicReviewIgnored')
    expect(getSettings().musicReviewIgnored).toEqual(['artist||case|djlara'])
    rmSync(dir, { recursive: true, force: true })
  })

  // Duplicate keys name file paths on this machine, and keeping them apart from the Music
  // review's means ignoring a group in one never hides it in the other unseen.
  it('keeps the ignored list review groups on this machine, apart from the Music ones', () => {
    const dir = mkdtempSync(join(tmpdir(), 'surco-config-'))
    setConfigDir(dir)
    saveSettings({ listReviewIgnored: ['a'], musicReviewIgnored: ['b'] })
    expect(read(syncedFile(dir))).not.toHaveProperty('listReviewIgnored')
    expect(read(syncedFile(dir))).not.toHaveProperty('musicReviewIgnored')
    expect(getSettings().listReviewIgnored).toEqual(['a'])
    expect(getSettings().musicReviewIgnored).toEqual(['b'])
    rmSync(dir, { recursive: true, force: true })
  })

  it('keeps per-machine values out of the synced file but allows the token through', () => {
    const dir = mkdtempSync(join(tmpdir(), 'surco-config-'))
    setConfigDir(dir)
    saveSettings({ discogsToken: 'secret', autoMatch: true, outputDir: '/Volumes/USB' })
    const synced = read(syncedFile(dir))
    for (const key of ['outputDir', 'hasSeenOnboarding', 'conversionCount', 'stats']) {
      expect(synced).not.toHaveProperty(key)
    }
    expect(synced.discogsToken).toBe('secret')
    expect(synced.autoMatch).toBe(true)
    expect(read(localFile()).outputDir).toBe('/Volumes/USB')
    expect(read(localFile()).discogsToken).toBeUndefined()
    expect(getSettings().discogsToken).toBe('secret')
    expect(getSettings().outputDir).toBe('/Volumes/USB')
  })

  // Pointing a second Mac at an already-populated folder must adopt those prefs,
  // not clobber them with this machine's — adopting is the whole point of syncing.
  it('adopts an existing settings file instead of overwriting it', () => {
    const dir = mkdtempSync(join(tmpdir(), 'surco-config-'))
    writeFileSync(syncedFile(dir), JSON.stringify({ filenameFormat: '{title}' }))
    setConfigDir(dir)
    expect(getSettings().filenameFormat).toBe('{title}')
  })

  // Going back to the default location must not lose the prefs accumulated in the
  // cloud folder: they are folded back into the local file first.
  it('keeps synced prefs when resetting to the default folder', () => {
    const dir = mkdtempSync(join(tmpdir(), 'surco-config-'))
    setConfigDir(dir)
    saveSettings({ keyNotation: 'musical' })
    setConfigDir(null)
    expect(getConfigDir()).toBeNull()
    expect(getSettings().keyNotation).toBe('musical')
  })
})

describe('shortcutOverrides', () => {
  // Old settings files predate the field, so the defaults merge must supply an empty
  // map (no overrides) rather than leaving it undefined; a saved override survives a
  // reload like every other setting.
  it('defaults to empty and round-trips a saved override', () => {
    expect(getSettings().shortcutOverrides).toEqual({})
    saveSettings({ shortcutOverrides: { add: ['mod', 'shift', 'a'] } })
    expect(getSettings().shortcutOverrides).toEqual({ add: ['mod', 'shift', 'a'] })
  })
})

describe('replaceSettings', () => {
  // A backup without the active flow was exported before flows existed, by an install that ran
  // Mix in 64, as a settings file without it is read. Restoring it put that DJ on the new
  // install's Entrada y drop.
  it('restores a backup from before flows on Mix in 64, as the install that exported it ran', () => {
    saveSettings({ activeCueFlow: 'entrada-y-drop' })
    replaceSettings({ theme: 'dark' })
    expect(getSettings().activeCueFlow).toBe('mix-in')
    expect(activeCueFlow(getSettings()).id).toBe('mix-in')
    replaceSettings({ theme: 'dark', activeCueFlow: 'entrada-y-drop' })
    expect(getSettings().activeCueFlow).toBe('entrada-y-drop')
  })

  // An imported backup is an untrusted input boundary, same as a renderer patch: a
  // corrupted file with string values under stats/conversionCount must not resurrect
  // or corrupt this machine's lifetime tallies. recordStat/recordConversion then do
  // `cur.stats[key] + n` / `cur.conversionCount + 1`, which would silently switch to
  // string concatenation ('HACKED' + 5, '999' + 1) instead of throwing.
  it('ignores corrupt imported values for stats and conversionCount', () => {
    replaceSettings({
      theme: 'dark',
      stats: { imported: 'HACKED' } as unknown as Settings['stats'],
      conversionCount: '999' as unknown as number,
    })
    expect(getSettings().stats.imported).toBe(0)
    expect(getSettings().conversionCount).toBe(0)
    expect(getSettings().theme).toBe('dark')
  })

  // The test above starts from zeroed tallies, so "ignore what the file says" and
  // "reset to zero" look identical there — and the restore did the second one. The
  // tallies are this machine's own history (they feed the stats card, and they are
  // LOCAL_KEYS precisely because they never travel between machines), so restoring
  // preferences must leave them exactly where they were. Importing a backup silently
  // wiped them, permanently.
  it("leaves this machine's tallies untouched when restoring a backup", () => {
    const start = getSettings()
    recordConversion()
    recordConversion()
    recordStat('imported', 40)
    const conversions = start.conversionCount + 2
    const imported = start.stats.imported + 40
    expect(getSettings().conversionCount).toBe(conversions)
    expect(getSettings().stats.imported).toBe(imported)

    replaceSettings({ theme: 'dark' })

    expect(getSettings().conversionCount).toBe(conversions)
    expect(getSettings().stats.imported).toBe(imported)
    expect(getSettings().theme).toBe('dark')
  })

  // The milestone is read against this machine's count, which a restore keeps: taking the
  // backup's would ask again for one already asked, or skip the next ones.
  it('keeps the donation milestone already asked about', () => {
    saveSettings({ donateNudgeMilestone: 2500 })
    replaceSettings({ theme: 'dark' })
    expect(getSettings().donateNudgeMilestone).toBe(2500)
    replaceSettings({ donateNudgeMilestone: 10000 })
    expect(getSettings().donateNudgeMilestone).toBe(2500)
  })

  it("keeps this machine's headphones over the backup's", () => {
    saveSettings({ headphones: { kind: 'channels' } })
    replaceSettings({ headphones: { kind: 'split' } })
    expect(getSettings().headphones).toEqual({ kind: 'channels' })
  })

  it("keeps this machine's audio output over the backup's", () => {
    saveSettings({ audioOutput: { id: 'here', label: 'Booth' } })
    replaceSettings({ audioOutput: { id: 'there', label: 'Other Mac' } })
    expect(getSettings().audioOutput).toEqual({ id: 'here', label: 'Booth' })
  })

  // Same rule when the backup carries its own tallies: the other machine's numbers are
  // not this machine's, so they are neither adopted nor allowed to zero what is here.
  // Read before rather than assumed, since these cases share one settings file.
  it('keeps the local tallies even when the backup carries its own', () => {
    recordConversion()
    recordStat('imported', 7)
    const before = getSettings()

    replaceSettings({
      theme: 'light',
      stats: { imported: 999 } as unknown as Settings['stats'],
      conversionCount: 500,
    })

    expect(getSettings().conversionCount).toBe(before.conversionCount)
    expect(getSettings().stats.imported).toBe(before.stats.imported)
  })

  // The engine and its vectors stay on this Mac through a restore: a switch rebuilt as off
  // would make the next launch delete every vector, and one restored as on would claim an
  // engine this Mac never downloaded.
  it("keeps this machine's Suenan parecido switch whatever the backup says", () => {
    saveSettings({ similarSound: true })

    replaceSettings({ theme: 'dark', similarSound: false })

    expect(getSettings().similarSound).toBe(true)

    saveSettings({ similarSound: false })
    replaceSettings({ similarSound: true })

    expect(getSettings().similarSound).toBe(false)
  })
})

describe('token sync', () => {
  // El usuario usa dos Macs con la carpeta de config en iCloud. El token de Discogs
  // es idéntico en ambas, así que debe viajar en el fichero compartido — no quedarse
  // atrás en cada máquina. Las rutas locales sí se quedan: no existen en la otra Mac.
  it('writes the Discogs token to the synced folder but keeps outputDir local', () => {
    const dir = mkdtempSync(join(tmpdir(), 'surco-sync-'))
    setConfigDir(dir)
    saveSettings({ discogsToken: 'abc123', outputDir: '/Users/me/Music' })

    const synced = JSON.parse(readFileSync(join(dir, 'settings.json'), 'utf-8'))
    const local = JSON.parse(readFileSync(join(app.getPath('userData'), 'settings.json'), 'utf-8'))

    expect(synced.discogsToken).toBe('abc123')
    expect(synced.outputDir).toBeUndefined()
    expect(local.outputDir).toBe('/Users/me/Music')
    expect(local.discogsToken).toBeUndefined()

    setConfigDir(null)
    rmSync(dir, { recursive: true, force: true })
  })

  // Antes de esta rama discogsToken era una LOCAL_KEY, así que un usuario con carpeta
  // sincronizada lo tenía SOLO en el fichero local, nunca en el sincronizado. Tras
  // pasar a synced, un fichero local rezagado con el token ya no cae en localOnly, y
  // el synced (aún sin token) gana con el default ''. Sin esta migración de lectura,
  // el token desaparece en el primer arranque tras actualizar.
  it('recovers a pre-upgrade token left behind in the local file when the synced file has none', () => {
    writeFileSync(
      join(app.getPath('userData'), 'settings.json'),
      JSON.stringify({ discogsToken: 'PRE-UPGRADE-TOKEN' }),
    )
    const dir = mkdtempSync(join(tmpdir(), 'surco-sync-'))
    writeFileSync(join(dir, 'settings.json'), JSON.stringify({ theme: 'dark' }))
    setConfigDir(dir)

    expect(getSettings().discogsToken).toBe('PRE-UPGRADE-TOKEN')

    setConfigDir(null)
    rmSync(dir, { recursive: true, force: true })
  })

  // No-regresión: si el fichero sincronizado ya trae su propio token, ese debe ganar
  // sobre cualquier resto rezagado en el local.
  it('keeps the synced token when the synced file already has one', () => {
    writeFileSync(
      join(app.getPath('userData'), 'settings.json'),
      JSON.stringify({ discogsToken: 'PRE-UPGRADE-TOKEN' }),
    )
    const dir = mkdtempSync(join(tmpdir(), 'surco-sync-'))
    writeFileSync(join(dir, 'settings.json'), JSON.stringify({ discogsToken: 'SYNCED-TOKEN' }))
    setConfigDir(dir)

    expect(getSettings().discogsToken).toBe('SYNCED-TOKEN')

    setConfigDir(null)
    rmSync(dir, { recursive: true, force: true })
  })

  // Un token vacío en el synced es un borrado deliberado (el usuario revocó su acceso a
  // Discogs), no una ausencia a migrar. La recuperación mira la PRESENCIA de la clave,
  // no si es truthy, para no resucitar el token desde un resto rezagado en el local.
  it('does not resurrect a token the user cleared to empty in the synced file', () => {
    writeFileSync(
      join(app.getPath('userData'), 'settings.json'),
      JSON.stringify({ discogsToken: 'OLD-STALE-TOKEN' }),
    )
    const dir = mkdtempSync(join(tmpdir(), 'surco-sync-'))
    writeFileSync(join(dir, 'settings.json'), JSON.stringify({ discogsToken: '' }))
    setConfigDir(dir)

    expect(getSettings().discogsToken).toBe('')

    setConfigDir(null)
    rmSync(dir, { recursive: true, force: true })
  })

  // Sin token en ninguno de los dos ficheros, el resultado es el default vacío — no hay
  // nada que recuperar ni que preservar.
  it('leaves the token empty when neither file has one', () => {
    writeFileSync(
      join(app.getPath('userData'), 'settings.json'),
      JSON.stringify({ outputDir: '/Users/me/Music' }),
    )
    const dir = mkdtempSync(join(tmpdir(), 'surco-sync-'))
    writeFileSync(join(dir, 'settings.json'), JSON.stringify({ theme: 'dark' }))
    setConfigDir(dir)

    expect(getSettings().discogsToken).toBe('')

    setConfigDir(null)
    rmSync(dir, { recursive: true, force: true })
  })
})

describe('migrateProviderDefaults', () => {
  // Earlier describes persist settings (and setConfigDir tests may leave a pointer
  // file); each case here must start from a genuinely clean profile or the
  // fresh-install assertions read another test's leftovers.
  const wipe = (): void => {
    rmSync(join(app.getPath('userData'), 'settings.json'), { force: true })
    rmSync(join(app.getPath('userData'), 'config-dir.json'), { force: true })
  }
  beforeEach(wipe)
  afterEach(wipe)

  // An existing install persisted its searchProviders before Deezer existed; without
  // this one-shot addition the new source would stay invisible exactly for the users
  // the feature was built for.
  it('adds deezer once to a pre-deezer providers array and sets the marker', () => {
    writeFileSync(
      join(app.getPath('userData'), 'settings.json'),
      JSON.stringify({ searchProviders: ['discogs', 'bandcamp'] }),
    )
    migrateProviderDefaults()
    const s = getSettings()
    expect(s.searchProviders.slice(0, 3)).toEqual(['discogs', 'bandcamp', 'deezer'])
    expect(s.deezerProviderMigrated).toBe(true)
  })

  // The marker is what keeps the migration from resurrecting the source on every
  // launch for a user who deliberately unticked it.
  it('does not re-add deezer after the user unticked it post-migration', () => {
    writeFileSync(
      join(app.getPath('userData'), 'settings.json'),
      JSON.stringify({ searchProviders: ['discogs'], deezerProviderMigrated: true }),
    )
    migrateProviderDefaults()
    expect(getSettings().searchProviders).not.toContain('deezer')
  })

  it('never duplicates deezer on a fresh install whose defaults already carry it', () => {
    migrateProviderDefaults()
    const s = getSettings()
    expect(s.searchProviders.filter((p) => p === 'deezer')).toHaveLength(1)
    expect(s.deezerProviderMigrated).toBe(true)
  })

  // MusicBrainz arrived after Deezer, so installs that already ran the Deezer step
  // would never see it without a second, independently marked addition.
  it('adds musicbrainz once to an install that already ran the deezer migration', () => {
    writeFileSync(
      join(app.getPath('userData'), 'settings.json'),
      JSON.stringify({
        searchProviders: ['discogs', 'bandcamp', 'deezer'],
        deezerProviderMigrated: true,
      }),
    )
    migrateProviderDefaults()
    const s = getSettings()
    expect(s.searchProviders).toEqual(['discogs', 'bandcamp', 'deezer', 'musicbrainz', 'itunes'])
    expect(s.musicbrainzProviderMigrated).toBe(true)
  })

  // An install older than both sources gets both in the same launch.
  it('adds deezer, musicbrainz and itunes together to a pre-deezer install', () => {
    writeFileSync(
      join(app.getPath('userData'), 'settings.json'),
      JSON.stringify({ searchProviders: ['discogs'] }),
    )
    migrateProviderDefaults()
    expect(getSettings().searchProviders).toEqual(['discogs', 'deezer', 'musicbrainz', 'itunes'])
  })

  // Each marker guards only its own source: unticking MusicBrainz must stick, and must
  // not stop a later launch from respecting a deliberately unticked Deezer either.
  it('does not re-add musicbrainz after the user unticked it post-migration', () => {
    writeFileSync(
      join(app.getPath('userData'), 'settings.json'),
      JSON.stringify({
        searchProviders: ['discogs'],
        deezerProviderMigrated: true,
        musicbrainzProviderMigrated: true,
        itunesProviderMigrated: true,
      }),
    )
    migrateProviderDefaults()
    expect(getSettings().searchProviders).toEqual(['discogs'])
  })

  it('adds itunes once to an install that already ran the deezer and musicbrainz migrations, since it would never see Apple Music otherwise', () => {
    writeFileSync(
      join(app.getPath('userData'), 'settings.json'),
      JSON.stringify({
        searchProviders: ['discogs', 'musicbrainz'],
        deezerProviderMigrated: true,
        musicbrainzProviderMigrated: true,
      }),
    )
    migrateProviderDefaults()
    const s = getSettings()
    expect(s.searchProviders).toEqual(['discogs', 'musicbrainz', 'itunes'])
    expect(s.itunesProviderMigrated).toBe(true)
  })

  it('does not re-add itunes after the user unticked it post-migration, so unticking Apple Music sticks', () => {
    writeFileSync(
      join(app.getPath('userData'), 'settings.json'),
      JSON.stringify({
        searchProviders: ['discogs'],
        deezerProviderMigrated: true,
        musicbrainzProviderMigrated: true,
        itunesProviderMigrated: true,
      }),
    )
    migrateProviderDefaults()
    expect(getSettings().searchProviders).not.toContain('itunes')
  })

  it('never duplicates itunes on a fresh install whose defaults already carry it', () => {
    migrateProviderDefaults()
    const s = getSettings()
    expect(s.searchProviders.filter((p) => p === 'itunes')).toHaveLength(1)
    expect(s.itunesProviderMigrated).toBe(true)
  })

  it('never duplicates musicbrainz on a fresh install whose defaults already carry it', () => {
    migrateProviderDefaults()
    const s = getSettings()
    expect(s.searchProviders.filter((p) => p === 'musicbrainz')).toHaveLength(1)
    expect(s.musicbrainzProviderMigrated).toBe(true)
  })

  // The marker syncs with the settings folder, so the user's second Mac, which reads the
  // same file, does not redo the addition after the user unticked the source on the first.
  it('writes the musicbrainz marker to the synced folder', () => {
    const dir = mkdtempSync(join(tmpdir(), 'surco-sync-'))
    setConfigDir(dir)
    migrateProviderDefaults()
    const synced = JSON.parse(readFileSync(join(dir, 'settings.json'), 'utf-8'))
    expect(synced.musicbrainzProviderMigrated).toBe(true)
    setConfigDir(null)
    rmSync(dir, { recursive: true, force: true })
  })
})

describe('migrateBackupPolicy', () => {
  const wipe = (): void => {
    rmSync(join(app.getPath('userData'), 'settings.json'), { force: true })
    rmSync(join(app.getPath('userData'), 'config-dir.json'), { force: true })
  }
  beforeEach(wipe)
  afterEach(wipe)

  // Settings are saved whole, so every install that ever pressed Save carries the old
  // default written out as 'always' — the new one would never reach them, and they are
  // exactly the users whose disks filled. A deliberate 'always' cannot be told apart
  // from the default, so it moves too and is one click back.
  it('moves an install saved under the old default onto the new one, once', () => {
    writeFileSync(
      join(app.getPath('userData'), 'settings.json'),
      JSON.stringify({ backupPolicy: 'always' }),
    )
    migrateBackupPolicy()
    const s = getSettings()
    expect(s.backupPolicy).toBe('audioChanges')
    expect(s.backupPolicyMigrated).toBe(true)
  })

  it('leaves a user who chose never alone', () => {
    writeFileSync(
      join(app.getPath('userData'), 'settings.json'),
      JSON.stringify({ backupPolicy: 'never' }),
    )
    migrateBackupPolicy()
    expect(getSettings().backupPolicy).toBe('never')
  })

  // The marker is what lets a user who puts 'always' back after the migration keep it.
  it('does not undo an always chosen after the migration ran', () => {
    writeFileSync(
      join(app.getPath('userData'), 'settings.json'),
      JSON.stringify({ backupPolicy: 'always', backupPolicyMigrated: true }),
    )
    migrateBackupPolicy()
    expect(getSettings().backupPolicy).toBe('always')
  })
})

describe('migrateBackupLimits', () => {
  const wipe = (): void => {
    rmSync(join(app.getPath('userData'), 'settings.json'), { force: true })
    rmSync(join(app.getPath('userData'), 'config-dir.json'), { force: true })
  }
  beforeEach(wipe)
  afterEach(wipe)

  // Settings are saved whole, so an install that pressed Save under the old defaults
  // carries 30 days and 10 GB written out and would never see the smaller ones.
  it('moves an install saved under the old limits onto the new ones, once', () => {
    writeFileSync(
      join(app.getPath('userData'), 'settings.json'),
      JSON.stringify({ backupRetentionDays: 30, backupMaxGb: 10 }),
    )
    migrateBackupLimits()
    const s = getSettings()
    expect(s.backupRetentionDays).toBe(7)
    expect(s.backupMaxGb).toBe(2)
    expect(s.backupLimitsMigrated).toBe(true)
  })

  it('leaves limits the user set to something else alone', () => {
    writeFileSync(
      join(app.getPath('userData'), 'settings.json'),
      JSON.stringify({ backupRetentionDays: 14, backupMaxGb: 5 }),
    )
    migrateBackupLimits()
    const s = getSettings()
    expect(s.backupRetentionDays).toBe(14)
    expect(s.backupMaxGb).toBe(5)
  })

  // The marker is what lets a user who puts 30 days or 10 GB back keep them.
  it('does not undo the old limits chosen again after the migration ran', () => {
    writeFileSync(
      join(app.getPath('userData'), 'settings.json'),
      JSON.stringify({ backupRetentionDays: 30, backupMaxGb: 10, backupLimitsMigrated: true }),
    )
    migrateBackupLimits()
    const s = getSettings()
    expect(s.backupRetentionDays).toBe(30)
    expect(s.backupMaxGb).toBe(10)
  })
})

// They run before the window is made: one that cannot write kept Surco from opening at all.
describe('runMigrations', () => {
  it('goes on past a migration that cannot be saved, and says which', () => {
    const next = vi.fn()
    const warn = vi.fn()
    function readOnly(): void {
      throw new Error('EROFS')
    }
    runMigrations([readOnly, next], warn)
    expect(next).toHaveBeenCalled()
    expect(warn).toHaveBeenCalledWith('readOnly could not be saved: Error: EROFS')
  })
})

describe('migrateOtherTagsLast', () => {
  const file = (): string => join(app.getPath('userData'), 'settings.json')
  const wipe = (): void => {
    rmSync(file(), { force: true })
    rmSync(join(app.getPath('userData'), 'config-dir.json'), { force: true })
  }
  beforeEach(wipe)
  afterEach(wipe)
  const stored = (ids: string[], rest: Record<string, unknown> = {}): void =>
    writeFileSync(
      file(),
      JSON.stringify({
        editorSections: ids.map((id) => ({ id, open: id === 'quality' })),
        ...rest,
      }),
    )
  const order = (): string[] => getSettings().editorSections.map((s) => s.id)

  // Settings are saved whole, so every install that pressed Save holds the old order and the
  // new default would never reach it.
  it('moves Other Metadata from its old place under the form to the end, once', () => {
    stored(['library', 'form', 'otherTags', 'quality', 'output'])
    migrateOtherTagsLast()
    expect(order()).toEqual(['library', 'form', 'quality', 'output', 'otherTags'])
    expect(getSettings().editorSections.find((s) => s.id === 'quality')?.open).toBe(true)
    expect(getSettings().otherTagsLastMigrated).toBe(true)
  })

  it('leaves it where the user put it, before and after the move', () => {
    stored(['library', 'form', 'quality', 'otherTags', 'output'])
    migrateOtherTagsLast()
    expect(order()).toEqual(['library', 'form', 'quality', 'otherTags', 'output'])

    stored(['library', 'form', 'otherTags', 'quality', 'output'], { otherTagsLastMigrated: true })
    migrateOtherTagsLast()
    expect(order()).toEqual(['library', 'form', 'otherTags', 'quality', 'output'])
  })
})

describe('migrateImportFields', () => {
  const wipe = (): void => {
    rmSync(join(app.getPath('userData'), 'settings.json'), { force: true })
    rmSync(join(app.getPath('userData'), 'config-dir.json'), { force: true })
  }
  beforeEach(wipe)
  afterEach(wipe)

  it('adds bpm, key, mix and isrc once to an import list saved before they could be imported', () => {
    writeFileSync(
      join(app.getPath('userData'), 'settings.json'),
      JSON.stringify({ importFields: ['title', 'artist'] }),
    )
    migrateImportFields()
    const s = getSettings()
    expect(s.importFields).toEqual(['title', 'artist', 'bpm', 'key', 'mixName', 'isrc'])
    expect(s.trackImportFieldsMigrated).toBe(true)
  })

  it('never re-adds a field the user opted out of after the migration ran', () => {
    writeFileSync(
      join(app.getPath('userData'), 'settings.json'),
      JSON.stringify({ importFields: ['title'], trackImportFieldsMigrated: true }),
    )
    migrateImportFields()
    expect(getSettings().importFields).toEqual(['title'])
  })

  it('respects an import list the user emptied on purpose, so Beatport never overwrites their bpm or key', () => {
    writeFileSync(
      join(app.getPath('userData'), 'settings.json'),
      JSON.stringify({ importFields: [] }),
    )
    migrateImportFields()
    expect(getSettings().importFields).toEqual([])
    expect(getSettings().trackImportFieldsMigrated).toBe(true)
  })

  it('does not duplicate fields a fresh install already imports', () => {
    migrateImportFields()
    const fields = getSettings().importFields ?? []
    expect(fields.filter((f) => f === 'bpm')).toHaveLength(1)
  })
})

describe('complete cues on close is per machine', () => {
  it('does not turn on for this Mac because another Mac turned it on in the synced folder', () => {
    writeFileSync(join(app.getPath('userData'), 'settings.json'), JSON.stringify({}))
    const dir = mkdtempSync(join(tmpdir(), 'surco-sync-'))
    writeFileSync(join(dir, 'settings.json'), JSON.stringify({ completeCuesOnClose: true }))
    setConfigDir(dir)

    expect(getSettings().completeCuesOnClose).toBe(false)

    setConfigDir(null)
    rmSync(dir, { recursive: true, force: true })
  })

  it('keeps it in this Mac only file when turned on with a synced folder', () => {
    writeFileSync(join(app.getPath('userData'), 'settings.json'), JSON.stringify({}))
    const dir = mkdtempSync(join(tmpdir(), 'surco-sync-'))
    writeFileSync(join(dir, 'settings.json'), JSON.stringify({}))
    setConfigDir(dir)

    saveSettings({ completeCuesOnClose: true })

    const synced = JSON.parse(readFileSync(join(dir, 'settings.json'), 'utf-8'))
    const local = JSON.parse(readFileSync(join(app.getPath('userData'), 'settings.json'), 'utf-8'))
    expect(synced.completeCuesOnClose).toBeUndefined()
    expect(local.completeCuesOnClose).toBe(true)
    expect(getSettings().completeCuesOnClose).toBe(true)

    setConfigDir(null)
    rmSync(dir, { recursive: true, force: true })
  })

  it('keeps the value it had on a Mac without a synced folder', () => {
    writeFileSync(
      join(app.getPath('userData'), 'settings.json'),
      JSON.stringify({ completeCuesOnClose: true }),
    )

    expect(getSettings().completeCuesOnClose).toBe(true)
  })
})

describe('cue flows', () => {
  it('jumps 16 bars by default for a settings file from before the manual editor', () => {
    writeFileSync(join(app.getPath('userData'), 'settings.json'), JSON.stringify({}))
    expect(getSettings().cueJumpBars).toBe(16)
  })

  it('repairs a jump the editor does not offer instead of leaving the arrows dead', () => {
    writeFileSync(
      join(app.getPath('userData'), 'settings.json'),
      JSON.stringify({ cueJumpBars: 12 }),
    )
    expect(getSettings().cueJumpBars).toBe(16)
  })

  it('starts cue saves staying on the track', () => {
    writeFileSync(join(app.getPath('userData'), 'settings.json'), JSON.stringify({}))
    expect(getSettings().cueSaveThen).toBe('stay')
  })

  it('keeps the chosen way to save cues', () => {
    saveSettings({ cueSaveThen: 'next' })
    expect(getSettings().cueSaveThen).toBe('next')
  })

  it('reads an unknown way to save cues as staying', () => {
    writeFileSync(
      join(app.getPath('userData'), 'settings.json'),
      JSON.stringify({ cueSaveThen: 'close' }),
    )
    expect(getSettings().cueSaveThen).toBe('stay')
  })

  it('starts a library copy on Update, which leaves its audio alone', () => {
    writeFileSync(join(app.getPath('userData'), 'settings.json'), JSON.stringify({}))
    expect(getSettings().libraryCopyAction).toBe('update')
  })

  it('keeps the action picked for a library copy', () => {
    saveSettings({ libraryCopyAction: 'replace' })
    expect(getSettings().libraryCopyAction).toBe('replace')
  })

  it('reads an unknown library copy action as Update', () => {
    writeFileSync(
      join(app.getPath('userData'), 'settings.json'),
      JSON.stringify({ libraryCopyAction: 'merge' }),
    )
    expect(getSettings().libraryCopyAction).toBe('update')
  })

  it('carries the arrow jump to another Mac with the flows', () => {
    writeFileSync(join(app.getPath('userData'), 'settings.json'), JSON.stringify({}))
    const dir = mkdtempSync(join(tmpdir(), 'surco-sync-'))
    writeFileSync(join(dir, 'settings.json'), JSON.stringify({}))
    setConfigDir(dir)
    saveSettings({ cueJumpBars: 32 })
    const synced = JSON.parse(readFileSync(join(dir, 'settings.json'), 'utf-8'))
    expect(synced.cueJumpBars).toBe(32)
    setConfigDir(null)
    rmSync(dir, { recursive: true, force: true })
  })

  it('quantizes hand-placed cues to the bar for a settings file from before the quantize choice', () => {
    writeFileSync(join(app.getPath('userData'), 'settings.json'), JSON.stringify({}))
    expect(getSettings().cueQuantize).toBe('bar')
  })

  it('repairs a quantize value the editor does not offer instead of leaving cues unsnapped', () => {
    writeFileSync(
      join(app.getPath('userData'), 'settings.json'),
      JSON.stringify({ cueQuantize: 'half' }),
    )
    expect(getSettings().cueQuantize).toBe('bar')
  })

  it('flags cues 10 ms off the beat for a settings file from before the tolerance choice, the drift a DJ already sees on the wave', () => {
    writeFileSync(join(app.getPath('userData'), 'settings.json'), JSON.stringify({}))
    expect(getSettings().cueGridTolerance).toBe(10)
  })

  it('repairs a tolerance the Cues tab does not offer instead of hiding or flooding the off-grid filter', () => {
    writeFileSync(
      join(app.getPath('userData'), 'settings.json'),
      JSON.stringify({ cueGridTolerance: 0 }),
    )
    expect(getSettings().cueGridTolerance).toBe(10)
  })

  it('carries the grid tolerance to another Mac with the rest of the cue settings', () => {
    writeFileSync(join(app.getPath('userData'), 'settings.json'), JSON.stringify({}))
    const dir = mkdtempSync(join(tmpdir(), 'surco-sync-'))
    writeFileSync(join(dir, 'settings.json'), JSON.stringify({}))
    setConfigDir(dir)
    saveSettings({ cueGridTolerance: 20 })
    const synced = JSON.parse(readFileSync(join(dir, 'settings.json'), 'utf-8'))
    expect(synced.cueGridTolerance).toBe(20)
    setConfigDir(null)
    rmSync(dir, { recursive: true, force: true })
  })

  it('carries the quantize value to another Mac with the flows', () => {
    writeFileSync(join(app.getPath('userData'), 'settings.json'), JSON.stringify({}))
    const dir = mkdtempSync(join(tmpdir(), 'surco-sync-'))
    writeFileSync(join(dir, 'settings.json'), JSON.stringify({}))
    setConfigDir(dir)
    saveSettings({ cueQuantize: 'beat' })
    const synced = JSON.parse(readFileSync(join(dir, 'settings.json'), 'utf-8'))
    expect(synced.cueQuantize).toBe('beat')
    setConfigDir(null)
    rmSync(dir, { recursive: true, force: true })
  })

  it('letters hot cues in track order for a settings file from before the choice, so A is always the first cue', () => {
    writeFileSync(join(app.getPath('userData'), 'settings.json'), JSON.stringify({}))
    expect(getSettings().cueLettersByTime).toBe(true)
  })

  it('keeps fixed pad letters for a DJ who turned the order off, and repairs a value that is not a boolean', () => {
    writeFileSync(
      join(app.getPath('userData'), 'settings.json'),
      JSON.stringify({ cueLettersByTime: false }),
    )
    expect(getSettings().cueLettersByTime).toBe(false)
    writeFileSync(
      join(app.getPath('userData'), 'settings.json'),
      JSON.stringify({ cueLettersByTime: 'no' }),
    )
    expect(getSettings().cueLettersByTime).toBe(true)
  })

  it('has the magnet on for a settings file from before the choice, so a dragged grid line finds the kick from the first time', () => {
    writeFileSync(join(app.getPath('userData'), 'settings.json'), JSON.stringify({}))
    expect(getSettings().cueGridMagnet).toBe(true)
  })

  it('keeps the magnet off for a DJ who turned it off, and repairs a value that is not a boolean', () => {
    writeFileSync(
      join(app.getPath('userData'), 'settings.json'),
      JSON.stringify({ cueGridMagnet: false }),
    )
    expect(getSettings().cueGridMagnet).toBe(false)
    writeFileSync(
      join(app.getPath('userData'), 'settings.json'),
      JSON.stringify({ cueGridMagnet: 'no' }),
    )
    expect(getSettings().cueGridMagnet).toBe(true)
  })

  it('saves the magnet choice', () => {
    writeFileSync(join(app.getPath('userData'), 'settings.json'), JSON.stringify({}))
    saveSettings({ cueGridMagnet: false })
    expect(getSettings().cueGridMagnet).toBe(false)
  })

  it('carries the letter order to another Mac with the flows', () => {
    writeFileSync(join(app.getPath('userData'), 'settings.json'), JSON.stringify({}))
    const dir = mkdtempSync(join(tmpdir(), 'surco-sync-'))
    writeFileSync(join(dir, 'settings.json'), JSON.stringify({}))
    setConfigDir(dir)
    saveSettings({ cueLettersByTime: false })
    const synced = JSON.parse(readFileSync(join(dir, 'settings.json'), 'utf-8'))
    expect(synced.cueLettersByTime).toBe(false)
    setConfigDir(null)
    rmSync(dir, { recursive: true, force: true })
  })

  it('shows the phrases and leaves the comment alone for a settings file from before the choice, so nobody finds counts written in their comments', () => {
    writeFileSync(join(app.getPath('userData'), 'settings.json'), JSON.stringify({}))
    expect(getSettings()).toMatchObject({ cuePhrasesShown: true, cuePhrasesAuto: false })
  })

  it('keeps the phrases off for a DJ who does not count them, and repairs values that are not booleans', () => {
    writeFileSync(
      join(app.getPath('userData'), 'settings.json'),
      JSON.stringify({ cuePhrasesShown: false, cuePhrasesAuto: true }),
    )
    expect(getSettings()).toMatchObject({ cuePhrasesShown: false, cuePhrasesAuto: true })
    writeFileSync(
      join(app.getPath('userData'), 'settings.json'),
      JSON.stringify({ cuePhrasesShown: 'no', cuePhrasesAuto: 'yes' }),
    )
    expect(getSettings()).toMatchObject({ cuePhrasesShown: true, cuePhrasesAuto: false })
  })

  it('suggests marks on its own for a settings file from before the choice, and repairs a value that is not a boolean', () => {
    writeFileSync(join(app.getPath('userData'), 'settings.json'), JSON.stringify({}))
    expect(getSettings().cueAutoMarkOnOpen).toBe(true)
    writeFileSync(
      join(app.getPath('userData'), 'settings.json'),
      JSON.stringify({ cueAutoMarkOnOpen: false }),
    )
    expect(getSettings().cueAutoMarkOnOpen).toBe(false)
    writeFileSync(
      join(app.getPath('userData'), 'settings.json'),
      JSON.stringify({ cueAutoMarkOnOpen: 'no' }),
    )
    expect(getSettings().cueAutoMarkOnOpen).toBe(true)
  })

  it('leaves new tracks unmarked unless the DJ turns it on, since Surco would write cues into their library on its own', () => {
    writeFileSync(join(app.getPath('userData'), 'settings.json'), JSON.stringify({}))
    expect(getSettings().cueAutoMarkNew).toBe(false)
    writeFileSync(
      join(app.getPath('userData'), 'settings.json'),
      JSON.stringify({ cueAutoMarkNew: true }),
    )
    expect(getSettings().cueAutoMarkNew).toBe(true)
    writeFileSync(
      join(app.getPath('userData'), 'settings.json'),
      JSON.stringify({ cueAutoMarkNew: 'yes' }),
    )
    expect(getSettings().cueAutoMarkNew).toBe(false)
  })

  // Surco would write its own analysis into the DJ's rekordbox, and what counts as a sure grid
  // is not measured yet: it stays off unless set to exactly true, and on this Mac only.
  it('keeps the setting off by default', () => {
    writeFileSync(join(app.getPath('userData'), 'settings.json'), JSON.stringify({}))
    expect(getSettings().rekordboxOwnAnalysis).toBe(false)
    writeFileSync(
      join(app.getPath('userData'), 'settings.json'),
      JSON.stringify({ rekordboxOwnAnalysis: 'yes' }),
    )
    expect(getSettings().rekordboxOwnAnalysis).toBe(false)
    writeFileSync(
      join(app.getPath('userData'), 'settings.json'),
      JSON.stringify({ rekordboxOwnAnalysis: true }),
    )
    expect(getSettings().rekordboxOwnAnalysis).toBe(true)
    expect(LOCAL_KEYS).toContain('rekordboxOwnAnalysis')
  })

  // Restoring a config exported while trying it, or a patch from the window, must never turn on
  // a switch no control shows.
  it('stays as it is when a config is imported or the window sends it', () => {
    writeFileSync(join(app.getPath('userData'), 'settings.json'), JSON.stringify({}))
    replaceSettings({ theme: 'dark', rekordboxOwnAnalysis: true })
    expect(getSettings().rekordboxOwnAnalysis).toBe(false)
    expect(getSettings().theme).toBe('dark')
    expect(sanitizeSettingsPatch({ rekordboxOwnAnalysis: true })).toEqual({})
  })

  it('shows To review unless the DJ hides it, and repairs a value that is not a boolean', () => {
    writeFileSync(join(app.getPath('userData'), 'settings.json'), JSON.stringify({}))
    expect(getSettings().toReviewShown).toBe(true)
    writeFileSync(
      join(app.getPath('userData'), 'settings.json'),
      JSON.stringify({ toReviewShown: false }),
    )
    expect(getSettings().toReviewShown).toBe(false)
    writeFileSync(
      join(app.getPath('userData'), 'settings.json'),
      JSON.stringify({ toReviewShown: 'x' }),
    )
    expect(getSettings().toReviewShown).toBe(true)
  })

  it('defaults phrase comments to the file and rekordbox, prepended, and repairs a hand-edited value', () => {
    writeFileSync(join(app.getPath('userData'), 'settings.json'), JSON.stringify({}))
    expect(getSettings()).toMatchObject({ commentsToFile: true, commentsReplace: false })
    writeFileSync(
      join(app.getPath('userData'), 'settings.json'),
      JSON.stringify({ commentsToFile: 'x', commentsReplace: 'x' }),
    )
    expect(getSettings()).toMatchObject({ commentsToFile: true, commentsReplace: false })
  })

  it('leaves Serato off for a settings file from before it existed', () => {
    writeFileSync(
      join(app.getPath('userData'), 'settings.json'),
      JSON.stringify({ syncEngineDj: true, addToEngineDj: true }),
    )
    expect(getSettings()).toMatchObject({ addToSerato: false, syncSerato: false })
  })

  it('places a flow in every DJ program for a settings file from before the choice', () => {
    writeFileSync(join(app.getPath('userData'), 'settings.json'), JSON.stringify({}))
    const s = getSettings()
    expect([
      s.cueFlowToRekordbox,
      s.cueFlowToTraktor,
      s.cueFlowToEngine,
      s.cueFlowToSerato,
      s.cueFlowToVirtualdj,
    ]).toEqual([true, true, true, true, true])
  })

  it('keeps a program the DJ took out of the flows, and repairs a value that is not a boolean', () => {
    writeFileSync(
      join(app.getPath('userData'), 'settings.json'),
      JSON.stringify({ cueFlowToTraktor: false, cueFlowToEngine: 'no', cueFlowToSerato: 'no' }),
    )
    expect(getSettings().cueFlowToTraktor).toBe(false)
    expect(getSettings().cueFlowToEngine).toBe(true)
    expect(getSettings().cueFlowToSerato).toBe(true)
    writeFileSync(
      join(app.getPath('userData'), 'settings.json'),
      JSON.stringify({ cueFlowToSerato: false }),
    )
    expect(getSettings().cueFlowToSerato).toBe(false)
  })

  it('carries which programs get the flows to another Mac with the flows', () => {
    writeFileSync(join(app.getPath('userData'), 'settings.json'), JSON.stringify({}))
    const dir = mkdtempSync(join(tmpdir(), 'surco-sync-'))
    writeFileSync(join(dir, 'settings.json'), JSON.stringify({}))
    setConfigDir(dir)
    saveSettings({ cueFlowToEngine: false })
    const synced = JSON.parse(readFileSync(join(dir, 'settings.json'), 'utf-8'))
    expect(synced.cueFlowToEngine).toBe(false)
    setConfigDir(null)
    rmSync(dir, { recursive: true, force: true })
  })

  it('lets Auto learn from the DJ’s corrections unless they turned it off, a value that is not a boolean counting as on', () => {
    writeFileSync(join(app.getPath('userData'), 'settings.json'), JSON.stringify({}))
    expect(getSettings().cueLearnFromEdits).toBe(true)
    writeFileSync(
      join(app.getPath('userData'), 'settings.json'),
      JSON.stringify({ cueLearnFromEdits: 'no' }),
    )
    expect(getSettings().cueLearnFromEdits).toBe(true)
    saveSettings({ cueLearnFromEdits: false })
    expect(getSettings().cueLearnFromEdits).toBe(false)
  })

  it('shows every source for a settings file from before sources could be hidden', () => {
    writeFileSync(join(app.getPath('userData'), 'settings.json'), JSON.stringify({}))
    expect(getSettings().hiddenSources).toEqual([])
  })

  it('repairs a hidden-sources value with unknown or repeated entries on every merge', () => {
    writeFileSync(
      join(app.getPath('userData'), 'settings.json'),
      JSON.stringify({ hiddenSources: ['rekordbox', 'djotron', 'rekordbox'] }),
    )
    expect(getSettings().hiddenSources).toEqual(['rekordbox'])
    saveSettings({ hiddenSources: ['appleMusic', 'appleMusic', 'x'] as never })
    expect(getSettings().hiddenSources).toEqual(['appleMusic'])
  })

  it('reads a settings file from before sessions as the stock wizard answers', () => {
    writeFileSync(join(app.getPath('userData'), 'settings.json'), JSON.stringify({}))
    expect(getSettings().sessionWizard).toEqual({
      minutes: 90,
      playMinutes: 2,
      freshShare: 0.15,
      preferCombos: true,
      harmony: 'free',
      tasteWeight: true,
      alternate: true,
      surprise: false,
    })
  })

  it('repairs wizard answers that came back wrong on every merge', () => {
    writeFileSync(
      join(app.getPath('userData'), 'settings.json'),
      JSON.stringify({ sessionWizard: { minutes: -3, freshShare: 5 } }),
    )
    expect(getSettings().sessionWizard.minutes).toBe(90)
    expect(getSettings().sessionWizard.freshShare).toBe(0.4)
  })

  it('keeps the sessions this Mac made on this Mac, since their ids belong to its own library', () => {
    expect(LOCAL_KEYS).toContain('sessionsMade')
    writeFileSync(
      join(app.getPath('userData'), 'settings.json'),
      JSON.stringify({ sessionsMade: ['7', 8, '7'] }),
    )
    expect(getSettings().sessionsMade).toEqual(['7'])
  })

  it('keeps the dismissed Matching suggestions on this Mac, since they name its own rekordbox tracks', () => {
    expect(LOCAL_KEYS).toContain('matchingDismissed')
    writeFileSync(
      join(app.getPath('userData'), 'settings.json'),
      JSON.stringify({ matchingDismissed: ['1|2', 3, '1|2', 'nope'] }),
    )
    expect(getSettings().matchingDismissed).toEqual(['1|2'])
  })

  it('carries the wizard answers to the other Macs', () => {
    writeFileSync(join(app.getPath('userData'), 'settings.json'), JSON.stringify({}))
    const dir = mkdtempSync(join(tmpdir(), 'surco-sync-'))
    writeFileSync(join(dir, 'settings.json'), JSON.stringify({}))
    setConfigDir(dir)
    saveSettings({ sessionWizard: { ...getSettings().sessionWizard, minutes: 120 } })
    const synced = JSON.parse(readFileSync(join(dir, 'settings.json'), 'utf-8'))
    expect(synced.sessionWizard.minutes).toBe(120)
    setConfigDir(null)
  })

  it('carries the hidden sources to another Mac, since the rail is the same wherever the DJ plays', () => {
    writeFileSync(join(app.getPath('userData'), 'settings.json'), JSON.stringify({}))
    const dir = mkdtempSync(join(tmpdir(), 'surco-sync-'))
    writeFileSync(join(dir, 'settings.json'), JSON.stringify({}))
    setConfigDir(dir)
    saveSettings({ hiddenSources: ['rekordbox'] })
    const synced = JSON.parse(readFileSync(join(dir, 'settings.json'), 'utf-8'))
    expect(synced.hiddenSources).toEqual(['rekordbox'])
    setConfigDir(null)
    rmSync(dir, { recursive: true, force: true })
  })

  it('starts a new install, with no settings file yet, on Entrada y drop', () => {
    rmSync(join(app.getPath('userData'), 'settings.json'), { force: true })
    expect(getSettings().activeCueFlow).toBe('entrada-y-drop')
    expect(activeCueFlow(getSettings()).id).toBe('entrada-y-drop')
  })

  // A file without the key was written before flows existed, by an install that ran Mix in 64:
  // the new default is for a new install only.
  it('gives a settings file from before flows the one bundled flow, active', () => {
    writeFileSync(join(app.getPath('userData'), 'settings.json'), JSON.stringify({}))
    expect(getSettings().cueFlows.map((f) => f.id)).toEqual(BUNDLED_FLOWS.map((f) => f.id))
    expect(getSettings().activeCueFlow).toBe('mix-in')
  })

  it('puts the default flow back into a synced file that lost it, so the section always has a flow', () => {
    writeFileSync(
      join(app.getPath('userData'), 'settings.json'),
      JSON.stringify({ cueFlows: [{ id: 'x', name: 'Solo 64', rules: [] }], activeCueFlow: 'x' }),
    )
    expect(getSettings().cueFlows.map((f) => f.id)).toEqual([
      ...BUNDLED_FLOWS.map((f) => f.id),
      'x',
    ])
    expect(getSettings().activeCueFlow).toBe('x')
  })

  it('keeps the Mi flujo and Solo CALL an earlier Surco stored, edits and the active choice included', () => {
    const mine: CueFlow = { ...MY_FLOW, rules: [{ ...MY_FLOW.rules[0], bars: 8 }] }
    writeFileSync(
      join(app.getPath('userData'), 'settings.json'),
      JSON.stringify({ cueFlows: [mine, ONE_AT_32, CALLS_ONLY], activeCueFlow: 'mine' }),
    )
    expect(getSettings().cueFlows).toEqual([...BUNDLED_FLOWS, mine])
    expect(getSettings().activeCueFlow).toBe('mine')
  })

  it('turns an untouched Una cue a 32 into Mix in 64, the active choice included, as the bundled flow it was', () => {
    writeFileSync(
      join(app.getPath('userData'), 'settings.json'),
      JSON.stringify({ cueFlows: [MY_FLOW, ONE_AT_32, CALLS_ONLY], activeCueFlow: 'one-at-32' }),
    )
    expect(getSettings().cueFlows).toEqual([...BUNDLED_FLOWS, MY_FLOW])
    expect(getSettings().activeCueFlow).toBe('mix-in')
  })

  it('brings a Mix in 64 stored at 64 bars, as an earlier build shipped it, to the 16 bars it really is, once, the active choice kept', () => {
    const shipped: CueFlow = { ...MIX_IN, rules: [{ ...MIX_IN.rules[0], bars: 64 }] }
    writeFileSync(
      join(app.getPath('userData'), 'settings.json'),
      JSON.stringify({ cueFlows: [MY_FLOW, shipped, CALLS_ONLY], activeCueFlow: 'mix-in' }),
    )
    migrateMixInBars()
    expect(getSettings().cueFlows).toEqual([...BUNDLED_FLOWS, MY_FLOW])
    expect(getSettings().activeCueFlow).toBe('mix-in')
    expect(getSettings().mixInBarsMigrated).toBe(true)
  })

  it('keeps a Mix in 64 the DJ sets back to 64 bars after the one-shot move, on every later load and launch', () => {
    writeFileSync(join(app.getPath('userData'), 'settings.json'), JSON.stringify({}))
    migrateMixInBars()
    const at64: CueFlow = { ...MIX_IN, rules: [{ ...MIX_IN.rules[0], bars: 64 }] }
    saveSettings({ cueFlows: [at64, MIX_IN_32] })
    migrateMixInBars()
    expect(getSettings().cueFlows.find((f) => f.id === at64.id)).toEqual(at64)
  })

  it('drops an untouched Solo CALL, moving the choice to Mix in 64 when it was the one in use, since Surco no longer offers it', () => {
    writeFileSync(
      join(app.getPath('userData'), 'settings.json'),
      JSON.stringify({ cueFlows: [MY_FLOW, CALLS_ONLY], activeCueFlow: 'calls-only' }),
    )
    expect(getSettings().cueFlows).toEqual([...BUNDLED_FLOWS, MY_FLOW])
    expect(getSettings().activeCueFlow).toBe('mix-in')
  })

  it('moves an active Solo CALL with no stored copy to Mix in 64, since there is no Solo CALL left to run', () => {
    writeFileSync(
      join(app.getPath('userData'), 'settings.json'),
      JSON.stringify({ activeCueFlow: 'calls-only' }),
    )
    expect(getSettings().activeCueFlow).toBe('mix-in')
    expect(getSettings().cueFlows.map((f) => f.id)).toEqual(BUNDLED_FLOWS.map((f) => f.id))
  })

  it('keeps a Solo CALL the DJ edited or renamed as a flow of the DJ', () => {
    const renamed: CueFlow = { ...CALLS_ONLY, name: 'Marcas' }
    const edited: CueFlow = { ...CALLS_ONLY, markPoint: false }
    writeFileSync(
      join(app.getPath('userData'), 'settings.json'),
      JSON.stringify({ cueFlows: [renamed], activeCueFlow: 'calls-only' }),
    )
    expect(getSettings().cueFlows).toEqual([...BUNDLED_FLOWS, renamed])
    expect(getSettings().activeCueFlow).toBe('calls-only')
    writeFileSync(
      join(app.getPath('userData'), 'settings.json'),
      JSON.stringify({ cueFlows: [edited], activeCueFlow: 'mine' }),
    )
    expect(getSettings().cueFlows).toEqual([...BUNDLED_FLOWS, edited, MY_FLOW])
  })

  it('keeps a Mix in 64 the DJ edited as the DJ made it', () => {
    const edited: CueFlow = { ...MIX_IN, name: 'Larga', rules: [{ ...MIX_IN.rules[0], bars: 64 }] }
    writeFileSync(
      join(app.getPath('userData'), 'settings.json'),
      JSON.stringify({ cueFlows: [edited], activeCueFlow: 'mix-in' }),
    )
    expect(getSettings().cueFlows).toEqual(
      BUNDLED_FLOWS.map((f) => (f.id === edited.id ? edited : f)),
    )
  })

  it('keeps a Una cue a 32 the DJ edited or renamed as a flow of the DJ, never losing it', () => {
    const edited: CueFlow = { ...ONE_AT_32, rules: [{ ...ONE_AT_32.rules[0], bars: 16 }] }
    const renamed: CueFlow = { ...ONE_AT_32, name: 'Mía' }
    for (const stored of [edited, renamed]) {
      writeFileSync(
        join(app.getPath('userData'), 'settings.json'),
        JSON.stringify({ cueFlows: [stored], activeCueFlow: 'one-at-32' }),
      )
      expect(getSettings().cueFlows).toEqual([...BUNDLED_FLOWS, stored])
      expect(getSettings().activeCueFlow).toBe('one-at-32')
    }
  })

  it('drops an untouched Una cue a 32 next to a Mix in 64 already there, moving the choice to it', () => {
    writeFileSync(
      join(app.getPath('userData'), 'settings.json'),
      JSON.stringify({ cueFlows: [MIX_IN, ONE_AT_32], activeCueFlow: 'one-at-32' }),
    )
    expect(getSettings().cueFlows).toEqual(BUNDLED_FLOWS)
    expect(getSettings().activeCueFlow).toBe('mix-in')
  })

  it('brings back Mi flujo for a file that has it active but no flows stored, so the DJ keeps the same cues', () => {
    writeFileSync(
      join(app.getPath('userData'), 'settings.json'),
      JSON.stringify({ activeCueFlow: 'mine' }),
    )
    expect(getSettings().cueFlows).toEqual([...BUNDLED_FLOWS, MY_FLOW])
    expect(activeCueFlow(getSettings())).toEqual(MY_FLOW)
  })

  it('keeps the stored Mi flujo of a synced folder another Mac wrote with an earlier Surco', () => {
    writeFileSync(join(app.getPath('userData'), 'settings.json'), JSON.stringify({}))
    const dir = mkdtempSync(join(tmpdir(), 'surco-sync-'))
    writeFileSync(
      join(dir, 'settings.json'),
      JSON.stringify({ cueFlows: [MY_FLOW, ONE_AT_32, CALLS_ONLY], activeCueFlow: 'mine' }),
    )
    setConfigDir(dir)
    expect(getSettings().cueFlows.map((f) => f.id)).toEqual([
      ...BUNDLED_FLOWS.map((f) => f.id),
      'mine',
    ])
    expect(activeCueFlow(getSettings())).toEqual(MY_FLOW)
    setConfigDir(null)
    rmSync(dir, { recursive: true, force: true })
  })

  it('follows the person to another Mac like the cue offset, not this Mac only', () => {
    writeFileSync(join(app.getPath('userData'), 'settings.json'), JSON.stringify({}))
    const dir = mkdtempSync(join(tmpdir(), 'surco-sync-'))
    writeFileSync(join(dir, 'settings.json'), JSON.stringify({}))
    setConfigDir(dir)
    saveSettings({ activeCueFlow: 'one-at-32' })
    const synced = JSON.parse(readFileSync(join(dir, 'settings.json'), 'utf-8'))
    expect(synced.activeCueFlow).toBe('one-at-32')
    setConfigDir(null)
    rmSync(dir, { recursive: true, force: true })
  })

  it('keeps Manual as the synced mode, so another Mac opens the editor in Manual too', () => {
    writeFileSync(join(app.getPath('userData'), 'settings.json'), JSON.stringify({}))
    saveSettings({ activeCueFlow: 'manual' })
    expect(getSettings().activeCueFlow).toBe('manual')
  })
})

// ⌘F was find & replace's own key until search took it, so a ⌘F saved for it then would
// take search's key away. It is cleared once; a ⌘F the user gives it later stays.
describe('the find & replace key', () => {
  it('clears a ⌘F saved for find & replace, once, and keeps the other keys', () => {
    writeFileSync(
      join(app.getPath('userData'), 'settings.json'),
      JSON.stringify({
        shortcutOverrides: {
          'find-replace': ['mod', 'f'],
          'toggle-sidebar': ['mod', 'shift', 'j'],
        },
      }),
    )
    migrateFindReplaceKey()
    expect(getSettings().shortcutOverrides).toEqual({ 'toggle-sidebar': ['mod', 'shift', 'j'] })
    expect(getSettings().findReplaceKeyMigrated).toBe(true)
  })

  it('keeps a ⌘F the user gives find & replace after the clear, on every later launch', () => {
    writeFileSync(join(app.getPath('userData'), 'settings.json'), JSON.stringify({}))
    migrateFindReplaceKey()
    saveSettings({ shortcutOverrides: { 'find-replace': ['mod', 'f'] } })
    migrateFindReplaceKey()
    expect(getSettings().shortcutOverrides).toEqual({ 'find-replace': ['mod', 'f'] })
  })
})

describe('the VirtualDJ library folder', () => {
  it('starts where VirtualDJ keeps it on a Mac and is turned off nowhere, with everything else as Serato starts', () => {
    writeFileSync(join(app.getPath('userData'), 'settings.json'), JSON.stringify({}))
    expect(getSettings()).toMatchObject({
      virtualdjLibraryDir: join(app.getPath('home'), 'Library', 'Application Support', 'VirtualDJ'),
      addToVirtualdj: false,
      syncVirtualdj: false,
      cueFlowToVirtualdj: true,
      virtualdjPlaylistsFieldOffered: false,
    })
  })

  it('never travels between machines, since the folder lives on this Mac only', () => {
    expect(LOCAL_KEYS).toContain('virtualdjLibraryDir')
  })

  it('keeps this Mac folder when a backup names one that does not exist here', () => {
    saveSettings({ virtualdjLibraryDir: app.getPath('userData') })
    replaceSettings({ virtualdjLibraryDir: '/nowhere/at/all/VirtualDJ' })
    expect(getSettings().virtualdjLibraryDir).toBe(app.getPath('userData'))
  })
})

describe('the collection path of each DJ program', () => {
  it('never travels between machines, since the library lives on this Mac only', () => {
    for (const key of [
      'rekordboxDbPath',
      'traktorNmlPath',
      'engineLibraryDir',
      'virtualdjLibraryDir',
    ]) {
      expect(LOCAL_KEYS).toContain(key)
    }
  })
})

describe('the analysis cache size', () => {
  const wipe = (): void => {
    rmSync(join(app.getPath('userData'), 'settings.json'), { force: true })
    rmSync(join(app.getPath('userData'), 'config-dir.json'), { force: true })
  }
  beforeEach(wipe)
  afterEach(wipe)

  // The disk it fills is this Mac's: a laptop and the studio Mac differ in what they spare.
  it('stays on the machine it was set on', () => {
    expect(LOCAL_KEYS).toContain('analysisCacheGb')
  })

  it('starts at 10 GB, about 10,000 tracks', () => {
    expect(defaults.analysisCacheGb).toBe(10)
  })

  it('repairs a size the file got wrong', () => {
    writeFileSync(
      join(app.getPath('userData'), 'settings.json'),
      JSON.stringify({ analysisCacheGb: 'lots' }),
    )
    expect(getSettings().analysisCacheGb).toBe(10)
  })
})

describe('the player columns', () => {
  const wipe = (): void => {
    rmSync(join(app.getPath('userData'), 'settings.json'), { force: true })
    rmSync(join(app.getPath('userData'), 'config-dir.json'), { force: true })
  }
  beforeEach(wipe)
  afterEach(wipe)

  // The DJ picks which columns the player shows and drags widths to fit once; losing
  // either on restart would make them redo it every session.
  it('keeps the chosen columns and the fitted widths across reads', () => {
    saveSettings({ playerColumns: ['title', 'year'], playerColumnWidths: { comment: 200 } })
    const again = getSettings()
    expect(again.playerColumns).toEqual(['title', 'year'])
    expect(again.playerColumnWidths).toEqual({ comment: 200 })
  })

  // No stored choice must read as "use the default columns", not as an empty selection.
  it('leaves the columns unset and the widths empty when the file has neither', () => {
    writeFileSync(join(app.getPath('userData'), 'settings.json'), JSON.stringify({}))
    expect(getSettings().playerColumns).toBeUndefined()
    expect(getSettings().playerColumnWidths).toEqual({})
  })
})

describe('settingsPatchEffects', () => {
  // The menu carries the shortcuts, the language and the View toggles, so a change to any
  // of them must rebuild it or the menu keeps showing the old state.
  it('rebuilds the menu for what the menu shows', () => {
    for (const patch of [
      { shortcutOverrides: {} },
      { language: 'de' },
      { showListWaves: false },
      { showStackedWaves: false },
      { showListPositions: true },
      { showRailNames: false },
      { showSidebar: true },
    ] as Partial<Settings>[])
      expect(settingsPatchEffects(patch).rebuildMenu).toBe(true)
  })

  it('leaves the menu alone for a setting it does not show', () => {
    expect(settingsPatchEffects({ completeCuesOnClose: true })).toEqual({
      rebuildMenu: false,
      pokeRekordboxWatch: true,
      announce: [],
      clearAutoMarkPending: false,
      syncSmartLists: false,
    })
  })

  // Ajustes always apply: turning a program on must create every smart list there, and a new
  // separator changes which tracks each list holds.
  it('syncs the smart lists for the settings that decide where they go and what they hold', () => {
    for (const patch of [
      { syncRekordbox: true },
      { syncTraktor: false },
      { syncEngineDj: true },
      { syncSerato: true },
      { syncVirtualdj: true },
      { groupingSeparator: ';' },
      { genreSeparator: '/' },
      { rekordboxDbPath: '/Volumes/USB/master.db' },
      { engineLibraryDir: '/Volumes/USB/Engine Library' },
      { traktorNmlPath: '/Volumes/USB/collection.nml' },
      { virtualdjLibraryDir: '/Volumes/USB/VirtualDJ' },
    ] as Partial<Settings>[])
      expect(settingsPatchEffects(patch).syncSmartLists).toBe(true)
    expect(settingsPatchEffects({ addToRekordbox: true }).syncSmartLists).toBe(false)
    expect(settingsPatchEffects({ visibleFields: ['genre'] }).syncSmartLists).toBe(false)
  })

  // Tracks left waiting would be marked the day the setting is turned on again, long after
  // the DJ saved them, so turning it off forgets them.
  it('forgets the tracks waiting to be marked only when Auto mark new tracks is turned off', () => {
    expect(settingsPatchEffects({ cueAutoMarkNew: false }).clearAutoMarkPending).toBe(true)
    expect(settingsPatchEffects({ cueAutoMarkNew: true }).clearAutoMarkPending).toBe(false)
    expect(settingsPatchEffects({ language: 'de' }).clearAutoMarkPending).toBe(false)
  })

  // A poke sets the rekordbox queue watch polling again, so only the setting that decides
  // whether it watches may trigger one.
  it('leaves the rekordbox watch alone for a setting it does not read', () => {
    expect(settingsPatchEffects({ language: 'de' }).pokeRekordboxWatch).toBe(false)
  })

  // A new library path means a different collection, so its queue announces again what
  // waits for it instead of what waited for the old one.
  it('announces the queue of each library whose path changed', () => {
    expect(
      settingsPatchEffects({ rekordboxDbPath: '/a', engineLibraryDir: '/b', traktorNmlPath: '/c' })
        .announce,
    ).toEqual(['rekordbox', 'engine', 'traktor'])
    expect(settingsPatchEffects({ traktorNmlPath: '' }).announce).toEqual(['traktor'])
  })
})
