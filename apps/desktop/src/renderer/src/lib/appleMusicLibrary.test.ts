import { describe, expect, it } from 'vitest'
import type { AppleMusicIndex } from './appleMusicLibrary'
import {
  buildLibraryIndex,
  entryDurationSec,
  findLibraryEntry,
  isInLibrary,
  replaceCandidate,
  staleLibraryCopy,
  topLibraryEntries,
} from './appleMusicLibrary'

describe('buildLibraryIndex / isInLibrary', () => {
  const index = buildLibraryIndex([
    { title: 'Strobe', artist: 'deadmau5' },
    { title: 'Sorrow Town (Phone On The Mix)', artist: 'Alfredo Pareja' },
    { title: 'Canción', artist: 'Estopa' },
  ])

  it('finds a song already in the library by exact title and primary artist', () => {
    expect(isInLibrary(index, { title: 'Strobe', artist: 'deadmau5' })).toBe(true)
  })

  it('misses a different song that merely shares the primary artist', () => {
    // A title the library does not hold must not be flagged just because the artist
    // matches — that is the whole point of keying on the title, so the user is not
    // told they already own a track they don't.
    expect(isInLibrary(index, { title: 'Some Other Track', artist: 'deadmau5' })).toBe(false)
  })

  it('matches an "&" collaboration whose library copy spells the co-artists shorter', () => {
    // Real case: the file tags the full collaboration ("Head Horny's & DJ Miguel Serna")
    // while Apple Music files it under a shorter spelling ("Head Horny's & Miguel Serna").
    // Requiring every candidate word ("dj") to appear would read it as not-owned, so we
    // keep only the lead artist before the "&" — still a subset of the library copy.
    const lib = buildLibraryIndex([{ title: 'Real', artist: "Head Horny's & Miguel Serna" }])
    expect(isInLibrary(lib, { title: 'Real', artist: "Head Horny's & DJ Miguel Serna" })).toBe(true)
  })

  it('splits a ";" collaboration so another rip of the library copy is still owned', () => {
    // Real case (20/12): the FLAC tags "Head Horny's; DJ Miguel Serna" while Music files a WAV
    // of the same mix, 2 s longer, under "Head Horny's & Miguel Serna". Read whole, the tag
    // brings a "dj" the library lacks and the library an "and" the tag lacks, so Music and
    // rekordbox both said the DJ did not have a track they held.
    const lib = buildLibraryIndex([
      {
        title: 'Rock Da House (Base Mix)',
        artist: "Head Horny's & Miguel Serna",
        durationSec: 419.48,
      },
    ])
    expect(
      isInLibrary(lib, {
        title: 'Rock Da House (Base Mix)',
        artist: "Head Horny's; DJ Miguel Serna",
        durationSec: 417.49,
      }),
    ).toBe(true)
  })

  it('owns a track whose library credit names a co-artist other than the lead', () => {
    // Real case (20/12): Discogs credits "Rockola, Head Horny's & DJ Miguel Serna", while Music
    // files the track under the producers alone. The lead "Rockola" is nowhere in Music's
    // credit, yet the act after it is, so the track is the DJ's.
    const lib = buildLibraryIndex([
      {
        title: 'Rock Da House (Base Mix)',
        artist: "Head Horny's & Miguel Serna",
        durationSec: 419.48,
      },
    ])
    expect(
      isInLibrary(lib, {
        title: 'Rock Da House (Base Mix)',
        artist: "Rockola, Head Horny's & DJ Miguel Serna",
        durationSec: 417.49,
      }),
    ).toBe(true)
  })

  it('does not own a same-titled song when no co-artist is in the library credit', () => {
    const lib = buildLibraryIndex([
      { title: 'Rock Da House (Base Mix)', artist: 'DJ Positive', durationSec: 419.48 },
    ])
    expect(
      isInLibrary(lib, {
        title: 'Rock Da House (Base Mix)',
        artist: "Rockola, Head Horny's & DJ Miguel Serna",
        durationSec: 417.49,
      }),
    ).toBe(false)
  })

  it('does not let a two-letter co-artist vouch for another act', () => {
    // "Jo" is a word inside many credits: one co-artist that short would own any same-titled
    // song by an act that merely contains it.
    const lib = buildLibraryIndex([{ title: 'Fever', artist: 'Jo Mendez', durationSec: 300 }])
    expect(isInLibrary(lib, { title: 'Fever', artist: 'Rockola & Jo', durationSec: 330 })).toBe(
      false,
    )
  })

  it('matches on the first artist only so a feat./multi-artist tag still finds the library copy', () => {
    // Apple Music keeps only the primary artist ("Alfredo Pareja"), while our tags
    // join collaborators ("Alfredo Pareja, Saint Etien"); an exact-artist compare
    // would read every collaboration as "not in library".
    expect(
      isInLibrary(index, {
        title: 'Sorrow Town (Phone On The Mix)',
        artist: 'Alfredo Pareja, Saint Etien',
      }),
    ).toBe(true)
  })

  it('drops an inline "feat." clause from the candidate artist so a lead-artist library copy still matches', () => {
    // DJ tags often spell the featured act inline ("Ken Laszlo Feat. Jenny") while Apple
    // Music keeps only the lead ("Ken Laszlo"). With no comma to split on, requiring every
    // candidate word to appear would read the song as not-owned; dropping the feature
    // clause mirrors the comma case so the badge and the filter agree it is in the library.
    const feat = buildLibraryIndex([{ title: 'When I Fall In Love', artist: 'Ken Laszlo' }])
    expect(
      isInLibrary(feat, { title: 'When I Fall In Love', artist: 'Ken Laszlo Feat. Jenny' }),
    ).toBe(true)
  })

  it('folds case, accents and punctuation so spelling drift between the tag and the library still matches', () => {
    // foldText is the same canonical key the search and Discogs scorer use, so the
    // hint never disagrees with them on what counts as the same song.
    expect(isInLibrary(index, { title: 'cancion', artist: 'ESTOPA' })).toBe(true)
  })

  it('reports not-in-library for a title the library does not hold', () => {
    expect(isInLibrary(index, { title: 'Ghosts n Stuff', artist: 'deadmau5' })).toBe(false)
  })

  it('never matches on an empty title or artist, which would otherwise flag everything', () => {
    expect(isInLibrary(index, { title: '', artist: 'deadmau5' })).toBe(false)
    expect(isInLibrary(index, { title: 'Strobe', artist: '  ' })).toBe(false)
  })

  // Whole-word matching: a primary artist must not match a longer name it only sits
  // inside as a substring, or a same-titled song by a different artist reads as owned.
  it('does not match an artist that is only a substring of a longer library artist', () => {
    const idx = buildLibraryIndex([{ title: 'Together', artist: 'Matador' }])
    expect(isInLibrary(idx, { title: 'Together', artist: 'Mat' })).toBe(false)
    expect(isInLibrary(idx, { title: 'Together', artist: 'Matador' })).toBe(true)
  })

  // The library still wins when it carries extra words around the primary artist.
  it('matches when the library artist adds words around the primary name', () => {
    const idx = buildLibraryIndex([{ title: 'Anthem', artist: 'Alfredo Pareja & Friends' }])
    expect(isInLibrary(idx, { title: 'Anthem', artist: 'Alfredo Pareja' })).toBe(true)
  })

  // A dotted acronym ("DJ F.R.A.N.K.") folds to single letters; the tag often keeps it
  // solid ("DJ. Frank"). Collapsing a run of single letters makes the two spellings agree.
  it('matches a dotted-acronym library artist against its solid-spelled tag', () => {
    const idx = buildLibraryIndex([{ title: 'Dinner', artist: 'DJ F.R.A.N.K.' }])
    expect(isInLibrary(idx, { title: 'Dinner', artist: 'DJ. Frank' })).toBe(true)
  })

  // A digit and its spelled-out word are the same name ("A7" vs "A Seven"): split the
  // letter/digit run and read number words as digits so the two forms meet.
  it('matches a digit artist against its spelled-out number', () => {
    const idx = buildLibraryIndex([{ title: 'Piece Of Heaven', artist: 'A Seven' }])
    expect(isInLibrary(idx, { title: 'Piece Of Heaven', artist: 'A7' })).toBe(true)
    const back = buildLibraryIndex([{ title: 'Four To The Floor', artist: 'DJ4' }])
    expect(isInLibrary(back, { title: 'Four To The Floor', artist: 'DJ Four' })).toBe(true)
  })

  // The same name spelled with and without a space after a leading initial ("DSigual" tag
  // vs "D Sigual" library) is one artist — a rip glued the initial onto the next word. Spaces
  // are the only difference, so compare with all of them removed; still whole-letters, so it
  // can't fuse two genuinely different names.
  it('matches an artist whose only difference is a space after a leading initial', () => {
    const idx = buildLibraryIndex([{ title: 'Technobox', artist: 'D Sigual', durationSec: 375 }])
    expect(isInLibrary(idx, { title: 'Technobox', artist: 'DSigual', durationSec: 375 })).toBe(true)
  })

  // A leading "The" is an article, noise around the same act: the tag spells "The Untidy DJs"
  // while the library files "Untidy DJ's". Dropping it (and the apostrophe-split "DJ's" folding
  // to "dj s", reconciled by the spaces-removed compare) lets the two meet.
  it('strips a leading "The" article from the artist', () => {
    const idx = buildLibraryIndex([{ title: 'Green', artist: "Untidy DJ's", durationSec: 385 }])
    expect(isInLibrary(idx, { title: 'Green', artist: 'The Untidy DJs', durationSec: 385 })).toBe(
      true,
    )
  })

  // Real case: the library files the act with the handle glued straight onto the name
  // ("Djmofly") while the tag spells it apart ("DJ Mofly"). The handle strip only sees a
  // spaced "dj ", so one side kept the handle and the other lost it — neither the word-set
  // compare nor the spaces-removed fallback could reconcile them. Splitting a glued leading
  // "dj" makes both sides fold to the same name.
  it('matches a glued "Dj" library artist against its spaced tag', () => {
    const idx = buildLibraryIndex([
      { title: 'Save My Love (26 Rmx)', artist: 'Djmofly', durationSec: 365 },
    ])
    expect(
      isInLibrary(idx, {
        title: 'Save My Love (Original Mix)',
        artist: 'DJ Mofly',
        durationSec: 365,
      }),
    ).toBe(true)
  })

  // And the mirror: the tag glues the handle while the library spells it apart.
  it('matches a glued "Dj" tag against its spaced library artist', () => {
    const idx = buildLibraryIndex([{ title: 'Save My Love (26 Rmx)', artist: 'DJ Mofly' }])
    expect(isInLibrary(idx, { title: 'Save My Love', artist: 'Djmofly' })).toBe(true)
  })

  // The glued split must not cut real names that merely start with "dj": both sides fold
  // the same way, so a genuine "Django" still matches itself and never a different act.
  it('keeps a real name starting with "dj" matching itself and nothing else', () => {
    const idx = buildLibraryIndex([{ title: 'Erased', artist: 'Django' }])
    expect(isInLibrary(idx, { title: 'Erased', artist: 'Django' })).toBe(true)
    expect(isInLibrary(idx, { title: 'Erased', artist: 'Someone Else' })).toBe(false)
  })

  // A "DJ"/"Dr."/"MC" handle is noise around the same act: "DJ Raúl Soto & DJ Jaime Gimeno"
  // (tag) is the "Raul Soto & Jaime Gimeno" the library files. Strip a leading handle so the
  // lead artist matches.
  it('strips a leading DJ/Dr./MC handle from the artist', () => {
    const idx = buildLibraryIndex([{ title: 'Poky Diablo', artist: 'Raul Soto & Jaime Gimeno' }])
    expect(
      isInLibrary(idx, { title: 'Poky Diablo', artist: 'DJ Raúl Soto & DJ Jaime Gimeno' }),
    ).toBe(true)
  })

  // And the other direction: the tag elaborates the act the library files under a shorter
  // name — a title prefix ("Dr. DJ Cerla" vs "DJ Cerla"), a trailing descriptor ("Three
  // Drives On A Vinyl" vs "Three Drives") or a "presents" credit ("Ricardo F. present
  // Chasis" vs "Ricardo F"). Match when one artist's words wholly contain the other's,
  // either way — still whole-word, so "Mat" never matches "Matador".
  it('matches when the candidate artist carries extra words around the library name', () => {
    const idx = buildLibraryIndex([
      { title: 'Rotterdam', artist: 'DJ Cerla' },
      { title: 'Greece', artist: 'Three Drives' },
      { title: 'Destroy', artist: 'Ricardo F' },
    ])
    expect(isInLibrary(idx, { title: 'Rotterdam', artist: 'Dr. DJ Cerla' })).toBe(true)
    expect(isInLibrary(idx, { title: 'Greece', artist: 'Three Drives On A Vinyl' })).toBe(true)
    expect(isInLibrary(idx, { title: 'Destroy', artist: 'Ricardo F. present Chasis' })).toBe(true)
  })

  // A "presents" credit joining two real acts ("Head Horny's presents Miguel Serna") names
  // the same collaboration the library files with an "&" ("Head Horny's & Miguel Serna").
  // The lone "presents" word sits between the two names, so neither side is a whole-word
  // subset of the other; treat "presents"/"pres." as a collaborator separator and keep the
  // lead, so the lead artist matches.
  it('matches a "presents" collaboration against the library "&" spelling', () => {
    const idx = buildLibraryIndex([
      { title: 'Keep It Together', artist: "Head Horny's & Miguel Serna", durationSec: 375 },
    ])
    expect(
      isInLibrary(idx, {
        title: 'Keep It Together',
        artist: "Head Horny's presents Miguel Serna",
        durationSec: 377,
      }),
    ).toBe(true)
  })

  // A Discogs disambiguator on the tag ("Aphex Twin (2)") must still match the plain
  // library name.
  it('strips a Discogs (n) disambiguator from the candidate artist', () => {
    const idx = buildLibraryIndex([{ title: 'Xtal', artist: 'Aphex Twin' }])
    expect(isInLibrary(idx, { title: 'Xtal', artist: 'Aphex Twin (2)' })).toBe(true)
  })

  // Some rips tag the title field as "Artist – Title" ("Debby – Maybe (Fields Of Love)"),
  // so the bare title never matches the library copy. With the artist known, strip a leading
  // copy of it off the title before keying.
  it('matches when the title field carries the artist as a prefix', () => {
    const idx = buildLibraryIndex([{ title: 'Maybe (Fields Of Love) (Club Vox)', artist: 'Debby' }])
    expect(isInLibrary(idx, { title: 'Debby - Maybe (Fields Of Love)', artist: 'Debby' })).toBe(
      true,
    )
  })

  // The reported case: a rip tagged with just the base title still matches the library
  // copy that keeps the release's version suffix — otherwise the badge says "in library"
  // (it found the canonical Discogs name) while the filter says it's missing.
  it('matches a base-title tag against a versioned library title', () => {
    const idx = buildLibraryIndex([{ title: 'It’s Not Over (Happy House)', artist: '3 Styles' }])
    expect(isInLibrary(idx, { title: 'It’s Not Over', artist: '3 Styles' })).toBe(true)
  })

  // And the other direction: a versioned tag matches a library copy stored under the base.
  it('matches a versioned tag against a base-title library entry', () => {
    const idx = buildLibraryIndex([{ title: 'It’s Not Over', artist: '3 Styles' }])
    expect(isInLibrary(idx, { title: 'It’s Not Over (Hard House)', artist: '3 Styles' })).toBe(true)
  })

  // Real case: a rip stacks two reissue markers ("Party Forever! (Original) (Remastered)")
  // while the library files the bare song. Stripping only the last group leaves "(Original)"
  // glued on and misses it, so all trailing version groups peel off down to the base title.
  it('matches a base title against a tag with two trailing version groups', () => {
    const idx = buildLibraryIndex([{ title: 'Party Forever', artist: 'Solar System' }])
    expect(
      isInLibrary(idx, {
        title: 'Party Forever! (Original) (Remastered)',
        artist: 'Solar System',
      }),
    ).toBe(true)
  })

  // The version-suffix tolerance must not blow the title gate open: a different song by
  // the same artist still reads as not-in-library.
  it('still misses a different base title by the same artist', () => {
    const idx = buildLibraryIndex([{ title: 'It’s Not Over (Happy House)', artist: '3 Styles' }])
    expect(isInLibrary(idx, { title: 'Da’ Bitch', artist: '3 Styles' })).toBe(false)
  })

  // The artist gate still applies across the base-title match.
  it('does not match a base title when the artist differs', () => {
    const idx = buildLibraryIndex([{ title: 'It’s Not Over (Happy House)', artist: '3 Styles' }])
    expect(isInLibrary(idx, { title: 'It’s Not Over', artist: 'Someone Else' })).toBe(false)
  })
})

describe('isInLibrary — version-aware scoring with duration', () => {
  // The reported case: the file is "Funky Feelings (Klubb Mix)" (6:07) but the library
  // holds a DIFFERENT version, "Funky Feelings (Klubb'ed Mix)" (8:06). Same base title and
  // artist, but distinct version suffixes AND far-apart durations — it's a different cut,
  // so the user must NOT be told they already own it. The version decides, not the base.
  it('does not match two different versions of one title when both name a distinct version', () => {
    const idx = buildLibraryIndex([
      { title: "Funky Feelings (Klubb'ed Mix)", artist: "Head Horny's", durationSec: 486 },
    ])
    expect(
      isInLibrary(idx, {
        title: 'Funky Feelings (Klubb Mix)',
        artist: 'Head Horny´s, Carlos Perez, K-Style',
        durationSec: 367,
      }),
    ).toBe(false)
  })

  // Reported 20/12: "Good Vibration (Hard House Mix)" (6:25.7) read as owned because the
  // library holds "Good Vibration (Klubbed Mix)" (6:23.7), another mix of the same EP. Two
  // named mixes two seconds apart are two cuts; only a length that coincides makes them one
  // recording filed under another name.
  it('does not match two named versions whose lengths are close but not the same recording', () => {
    const idx = buildLibraryIndex([
      { title: 'Good Vibration (Klubbed Mix)', artist: 'Alfredo Pareja', durationSec: 383.706 },
    ])
    expect(
      isInLibrary(idx, {
        title: 'Good Vibration (Hard House Mix)',
        artist: 'Alfredo Pareja',
        durationSec: 385.707,
      }),
    ).toBe(false)
  })

  // The same exact version (identical suffix) is owned even when the probed length differs
  // by a few seconds — a gap, fade or encoder rounding shifts the duration without it being
  // a different cut. Identical full title wins; duration only ever separates differing ones.
  it('matches the same version when only the duration drifts by a few seconds', () => {
    const idx = buildLibraryIndex([
      { title: 'Funky Feelings (Klubb Mix)', artist: "Head Horny's", durationSec: 367 },
    ])
    expect(
      isInLibrary(idx, {
        title: 'Funky Feelings (Klubb Mix)',
        artist: 'Head Horny´s, Carlos Perez, K-Style',
        durationSec: 372,
      }),
    ).toBe(true)
  })

  // The library title is just "Funky Feelings" while the file's title field carries the whole
  // release path "… - 04 Funky Feelings (Klubb Mix)". The library title is a trailing
  // word-run of the candidate, with the artist matching, so it's still found.
  it('matches when the library title is the tail of a full-filename title field', () => {
    const idx = buildLibraryIndex([{ title: 'Funky Feelings', artist: "Head Horny's" }])
    expect(
      isInLibrary(idx, {
        title: 'Funky Feelings 2026 - Alegria & Fuego - 04 Funky Feelings (Klubb Mix)',
        artist: 'Head Horny´s, Carlos Perez, K-Style',
      }),
    ).toBe(true)
  })

  // Duration is only a separator, never a gate: when one side has no duration (a library row
  // Music reported none for, or a Discogs-suggested candidate that carries none), an exact
  // title+artist still matches — the duration weight simply drops out.
  it('matches on title and artist alone when a duration is missing on either side', () => {
    const idx = buildLibraryIndex([{ title: 'Strobe', artist: 'deadmau5' }])
    expect(isInLibrary(idx, { title: 'Strobe', artist: 'deadmau5', durationSec: 634 })).toBe(true)
    const withDur = buildLibraryIndex([{ title: 'Strobe', artist: 'deadmau5', durationSec: 634 }])
    expect(isInLibrary(withDur, { title: 'Strobe', artist: 'deadmau5' })).toBe(true)
  })

  // Even with durations present and far apart, an identical full title (same version) stays
  // owned — encodes the rule that title identity outranks duration, which only separates
  // genuinely different version suffixes.
  it('keeps an identical-version match owned despite a large duration gap', () => {
    const idx = buildLibraryIndex([
      { title: 'Strobe (Club Mix)', artist: 'deadmau5', durationSec: 600 },
    ])
    expect(
      isInLibrary(idx, { title: 'Strobe (Club Mix)', artist: 'deadmau5', durationSec: 300 }),
    ).toBe(true)
  })

  // Reported 10/12: "Lookin' Good (Re-Rub) (2026)" (6:04) read as owned because the library
  // holds the original "Lookin' Good" (6:48). Only one side names a version, so the title
  // counted as identical and the 44 s gap carried too little weight to say otherwise. Every
  // such pair in a real library more than 8 s apart was another cut (acapella, remix,
  // extended), so a far length makes a one-sided version a different version.
  it('does not match a versioned tag against a base-title entry of a far length', () => {
    const idx = buildLibraryIndex([
      { title: "Lookin' Good", artist: 'Lisa Lashes', durationSec: 407.986 },
    ])
    expect(
      isInLibrary(idx, {
        title: "Lookin' Good (Re-Rub) (2026)",
        artist: 'Lisa Lashes',
        durationSec: 364.138,
      }),
    ).toBe(false)
  })

  // rekordbox floors Length to whole seconds: an entry of 300 was cut anywhere up to 300.99,
  // so a 308.5 s file sits 7.5 s from it, still the same cut.
  it('measures a one-sided version against the second a whole-second entry stands for', () => {
    const idx = buildLibraryIndex([
      { title: 'Song (Original Mix)', artist: 'Someone', durationSec: 300 },
    ])
    expect(isInLibrary(idx, { title: 'Song', artist: 'Someone', durationSec: 308.5 })).toBe(true)
  })

  it('does not match a base-title tag against a versioned entry of a far length', () => {
    const idx = buildLibraryIndex([
      { title: 'In My Eyes (DJ Philip Remix)', artist: 'Milk Inc.', durationSec: 420 },
    ])
    expect(isInLibrary(idx, { title: 'In My Eyes', artist: 'Milk Inc.', durationSec: 374.7 })).toBe(
      false,
    )
  })

  // A vinyl rip tagged with just the base title runs a few seconds off the release's
  // versioned copy (lead-in, run-out), and it is still the same cut.
  it('keeps a base-title rip owned when its length is a few seconds off the versioned copy', () => {
    const idx = buildLibraryIndex([
      { title: 'It’s Not Over (Happy House)', artist: '3 Styles', durationSec: 400 },
    ])
    expect(isInLibrary(idx, { title: 'It’s Not Over', artist: '3 Styles', durationSec: 395 })).toBe(
      true,
    )
  })
})

// Measured 14/10 sweeping a real NAS against its library: 18 of 357 files whose very audio
// was in Apple Music read "not in Apple Music", almost all with the right title but a
// different or missing artist (a credit Music files elsewhere, a garbage tag, a file whose
// artist lives only in its folder name). The same title at the same length is the same
// recording, whoever it is credited to.
describe('isInLibrary — same title and length under another artist', () => {
  it('matches the same title within a second of length though Music credits someone else', () => {
    const idx = buildLibraryIndex([
      { title: 'Save Me', artist: 'DJ Charly & Garlic', durationSec: 287.412 },
    ])
    expect(isInLibrary(idx, { title: 'Save Me', artist: 'DJ Josh', durationSec: 287.41 })).toBe(
      true,
    )
  })

  it('matches a file with no artist tag by its title and length', () => {
    const idx = buildLibraryIndex([
      { title: 'Drop The Bass', artist: 'Committee', durationSec: 395.2 },
    ])
    expect(isInLibrary(idx, { title: 'Drop The Bass', artist: '', durationSec: 395.9 })).toBe(true)
  })

  // Reported 06/12: Music holds Latin Brainbashers' "Fiesta" 0.6 s off Dj Miguel Serna's,
  // and the file read as owned. Real copies credited elsewhere measured 0.000 s apart in
  // that library, so a credit that names someone else only yields to a near-exact length.
  it('misses a common title by another credited artist 0.6 s apart', () => {
    const idx = buildLibraryIndex([
      { title: 'Fiesta', artist: 'Latin Brainbashers', durationSec: 332.186004638672 },
    ])
    expect(
      isInLibrary(idx, {
        title: 'Fiesta',
        artist: 'Dj Miguel Serna, Alex Cervera, RAVEOUT500',
        durationSec: 331.578957,
      }),
    ).toBe(false)
  })

  // rekordbox floors its Length to whole seconds, so a copy credited elsewhere at 287.41 s
  // is filed as 287: the near-exact length is judged against the second it was cut from.
  it('matches a copy credited elsewhere in a library that stores whole seconds', () => {
    const idx = buildLibraryIndex([
      { title: 'Save Me', artist: 'DJ Charly & Garlic', durationSec: 287 },
    ])
    expect(isInLibrary(idx, { title: 'Save Me', artist: 'DJ Josh', durationSec: 287.41 })).toBe(
      true,
    )
  })

  it('misses a common title by another credited artist in whole seconds 0.4 s short', () => {
    const idx = buildLibraryIndex([
      { title: 'Fiesta', artist: 'Latin Brainbashers', durationSec: 332 },
    ])
    expect(
      isInLibrary(idx, { title: 'Fiesta', artist: 'Dj Miguel Serna', durationSec: 331.578957 }),
    ).toBe(false)
  })

  it('misses a same-titled song by another artist over a second longer', () => {
    const idx = buildLibraryIndex([
      { title: 'Touch Me', artist: 'Masquerade', durationSec: 305.385986328125 },
    ])
    expect(
      isInLibrary(idx, { title: 'Touch Me', artist: 'Mike Humanoid', durationSec: 304.087 }),
    ).toBe(false)
  })

  // The tail match exists for a title field holding the whole file name; without the artist
  // to vouch for it, a one-word library title would claim every title ending in that word.
  it('does not let a short library title claim a longer one by its last word', () => {
    const idx = buildLibraryIndex([{ title: 'Love', artist: 'Tito Dj', durationSec: 342.5 }])
    expect(
      isInLibrary(idx, {
        title: 'Your Love (Get Far Remix)',
        artist: 'Fargetta Feat. Lorna',
        durationSec: 342.16,
      }),
    ).toBe(false)
  })

  it('does not match two named versions of a title by another artist', () => {
    const idx = buildLibraryIndex([
      { title: 'Forever (Radio Edit)', artist: 'Dee Dee', durationSec: 210 },
    ])
    expect(
      isInLibrary(idx, { title: 'Forever (Club Mix)', artist: 'Someone Else', durationSec: 210 }),
    ).toBe(false)
  })
})

describe('staleLibraryCopy', () => {
  // The replace flow: Surco converted the FLAC to AIFF and added it to Apple Music, but
  // the library still holds the old MP3 rip of the same song. The matcher must name THAT
  // entry — never the copy Surco just added — so the footer can offer deleting it. The
  // label carries the entry's own artist/title as Music shows them: the match is a scored
  // hint, so the confirm dialog must let the user verify WHICH row Music will delete.
  it('names the matching library entry that is not the copy Surco just added', () => {
    const idx = buildLibraryIndex([
      {
        title: 'Save My Love (26 Rmx)',
        artist: 'Djmofly',
        durationSec: 365,
        persistentId: 'OLDCOPY123456789',
      },
      {
        title: 'Save My Love (Original Mix)',
        artist: 'DJ Mofly',
        durationSec: 365,
        persistentId: 'NEWCOPY123456789',
      },
    ])
    const candidate = { title: 'Save My Love (Original Mix)', artist: 'DJ Mofly', durationSec: 365 }
    expect(staleLibraryCopy(idx, candidate, 'NEWCOPY123456789')).toEqual({
      persistentId: 'OLDCOPY123456789',
      label: 'Djmofly - Save My Love (26 Rmx)',
    })
  })

  // Before the snapshot refreshes, the index may hold only the new copy itself; offering
  // to delete it would remove the track the user just added.
  it('returns null when the only match is the added copy itself', () => {
    const idx = buildLibraryIndex([
      { title: 'Strobe', artist: 'deadmau5', durationSec: 634, persistentId: 'NEWCOPY123456789' },
    ])
    const candidate = { title: 'Strobe', artist: 'deadmau5', durationSec: 634 }
    expect(staleLibraryCopy(idx, candidate, 'NEWCOPY123456789')).toBe(null)
  })

  // A row with no persistent ID (an old-shape dump, or an Engine DJ row) can't be
  // deleted, so it is never offered as a stale copy.
  it('returns null for a matching entry that carries no persistent ID', () => {
    const idx = buildLibraryIndex([{ title: 'Strobe', artist: 'deadmau5', durationSec: 634 }])
    const candidate = { title: 'Strobe', artist: 'deadmau5', durationSec: 634 }
    expect(staleLibraryCopy(idx, candidate, 'NEWCOPY123456789')).toBe(null)
  })

  // The stale offer rides the same threshold as the membership badge: a different song
  // must never be offered for deletion.
  it('returns null when no library entry matches the candidate', () => {
    const idx = buildLibraryIndex([
      {
        title: 'Ghosts n Stuff',
        artist: 'deadmau5',
        durationSec: 200,
        persistentId: 'AAAABBBBCCCCDDDD',
      },
    ])
    const candidate = { title: 'Strobe', artist: 'deadmau5', durationSec: 634 }
    expect(staleLibraryCopy(idx, candidate, 'NEWCOPY123456789')).toBe(null)
  })
})

function indexOf(
  rows: { title: string; artist: string; durationSec?: number; persistentId?: string }[],
): AppleMusicIndex {
  return buildLibraryIndex(rows)
}

describe('replaceCandidate', () => {
  it('names the copy a loaded file would replace', () => {
    const idx = indexOf([
      {
        title: 'Possession (Dececio Remix)',
        artist: 'Transfer',
        durationSec: 372,
        persistentId: 'PID1',
      },
    ])

    expect(
      replaceCandidate(idx, {
        title: 'Possession (Dececio Remix)',
        artist: 'Transfer',
        durationSec: 372,
      }),
    ).toEqual({ persistentId: 'PID1', label: expect.any(String) })
  })

  // Nothing matching is the ordinary case for a track the user does not own yet: it simply
  // gets added, which is what happens today.
  it('finds nothing when the library does not have the song', () => {
    const idx = indexOf([
      { title: 'Otra cosa', artist: 'Alguien', durationSec: 200, persistentId: 'PID1' },
    ])

    expect(
      replaceCandidate(idx, {
        title: 'Possession (Dececio Remix)',
        artist: 'Transfer',
        durationSec: 372,
      }),
    ).toBeNull()
  })

  // Replacing on a guess can delete the wrong song, and the library really does hold
  // near-identical entries — the user has four playlists named "95", two of them the same
  // name in the same folder. With more than one match the answer is "ask", never a pick.
  it('refuses to choose between two equally good matches', () => {
    const idx = indexOf([
      { title: 'Possession', artist: 'Transfer', durationSec: 372, persistentId: 'PID1' },
      { title: 'Possession', artist: 'Transfer', durationSec: 372, persistentId: 'PID2' },
    ])

    expect(
      replaceCandidate(idx, { title: 'Possession', artist: 'Transfer', durationSec: 372 }),
    ).toEqual({ ambiguous: ['PID1', 'PID2'] })
  })

  // An entry Music reported no persistent ID for cannot be replaced — there is nothing to
  // address — so it is not offered as a candidate.
  it('ignores an entry with no persistent ID', () => {
    const idx = indexOf([{ title: 'Possession', artist: 'Transfer', durationSec: 372 } as never])

    expect(
      replaceCandidate(idx, { title: 'Possession', artist: 'Transfer', durationSec: 372 }),
    ).toBeNull()
  })
})

describe('findLibraryEntry', () => {
  it('returns the matched entry with its path', () => {
    const idx = buildLibraryIndex([
      { title: 'Strobe', artist: 'deadmau5', path: '/music/deadmau5/strobe.mp3' },
    ])
    expect(findLibraryEntry(idx, { title: 'Strobe', artist: 'deadmau5' })?.path).toBe(
      '/music/deadmau5/strobe.mp3',
    )
  })

  it('returns null when nothing in the index matches', () => {
    const idx = buildLibraryIndex([{ title: 'Strobe', artist: 'deadmau5' }])
    expect(findLibraryEntry(idx, { title: 'Other', artist: 'deadmau5' })).toBeNull()
  })

  it('picks the remix whose length is closest', () => {
    const idx = buildLibraryIndex([
      {
        title: 'Never Leave U (Radio Edit)',
        artist: 'Lumidelic',
        durationSec: 180,
        path: '/radio',
      },
      {
        title: 'Never Leave U (Extended Mix)',
        artist: 'Lumidelic',
        durationSec: 361,
        path: '/extended',
      },
    ])
    expect(
      findLibraryEntry(idx, { title: 'Never Leave U (Extended Mix)', artist: 'Lumidelic' }, 360)
        ?.path,
    ).toBe('/extended')
  })

  it('keeps isInLibrary answering as before', () => {
    const idx = buildLibraryIndex([{ title: 'Strobe', artist: 'deadmau5', path: '/a' }])
    expect(isInLibrary(idx, { title: 'Strobe', artist: 'deadmau5' })).toBe(true)
    expect(isInLibrary(idx, { title: 'Other', artist: 'deadmau5' })).toBe(false)
  })
})

describe('topLibraryEntries', () => {
  it('returns every entry tied at the top score, since none of them can be told apart', () => {
    const idx = indexOf([
      { title: 'Possession', artist: 'Transfer', durationSec: 372, persistentId: 'PID1' },
      { title: 'Possession', artist: 'Transfer', durationSec: 372, persistentId: 'PID2' },
    ])
    expect(
      topLibraryEntries(idx, { title: 'Possession', artist: 'Transfer', durationSec: 372 }).map(
        (entry) => entry.persistentId,
      ),
    ).toEqual(['PID1', 'PID2'])
  })

  it('returns only the clearly best entry when a weaker variant also matches', () => {
    const idx = indexOf([
      { title: 'Possession', artist: 'Transfer', durationSec: 372, persistentId: 'PID1' },
      {
        title: 'Possession (Radio Edit)',
        artist: 'Transfer',
        durationSec: 367,
        persistentId: 'PID2',
      },
    ])
    const candidate = { title: 'Possession', artist: 'Transfer', durationSec: 372 }
    expect(replaceCandidate(idx, candidate)).toEqual({ ambiguous: ['PID1', 'PID2'] })
    expect(topLibraryEntries(idx, candidate).map((entry) => entry.persistentId)).toEqual(['PID1'])
  })

  // A radio edit minutes shorter is another cut, so it no longer makes the replacement
  // ambiguous: the full-length copy is the one offered.
  it('offers the full-length copy alone when the other variant is a far-shorter edit', () => {
    const idx = indexOf([
      { title: 'Possession', artist: 'Transfer', durationSec: 372, persistentId: 'PID1' },
      {
        title: 'Possession (Radio Edit)',
        artist: 'Transfer',
        durationSec: 210,
        persistentId: 'PID2',
      },
    ])
    const candidate = { title: 'Possession', artist: 'Transfer', durationSec: 372 }
    expect(replaceCandidate(idx, candidate)).toEqual({
      persistentId: 'PID1',
      label: 'Transfer - Possession',
    })
  })
})

// Music's own length stands in for the measured one while its copy is still found or read, so
// a copy is not dropped for a length Music already knows.
describe('entryDurationSec', () => {
  const index = buildLibraryIndex([
    { title: 'Strobe', artist: 'deadmau5', persistentId: 'A1', durationSec: 95 },
    { title: 'Ghosts', artist: 'deadmau5', persistentId: 'B2' },
  ])

  it("gives the entry's length by its persistent ID", () => {
    expect(entryDurationSec(index, 'A1')).toBe(95)
  })

  it('gives nothing for an entry without a length or not in the library', () => {
    expect(entryDurationSec(index, 'B2')).toBeUndefined()
    expect(entryDurationSec(index, 'ZZ')).toBeUndefined()
    expect(entryDurationSec(null, 'A1')).toBeUndefined()
  })
})
