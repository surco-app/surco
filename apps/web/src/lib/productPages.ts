// Pages written for one search intent each, in English first. Their copy lives here and
// not in the locale files because locale parity would demand all eight languages at once;
// a page moves into the locales when it is translated.
//
// Every claim about another product was checked on that product's own site in December
// 2026 (docs/seo/COMPETITOR-ANALYSIS.md). Change one only against its source.

type Item = { title: string; text: string }
type Tone = 'danger' | 'warn' | 'neutral'
type Shot = { src: string; alt: string; caption: string; width: number; height: number }

export type Block =
  | { kind: 'spectra'; title: string; lede: string }
  | { kind: 'steps'; title: string; items: Item[]; footnote?: string }
  | { kind: 'rows'; title: string; lede?: string; items: Item[] }
  | { kind: 'list'; title: string; items: (Item & { tone: Tone })[] }
  | {
      kind: 'compare'
      title: string
      products: string[]
      rows: { label: string; cells: string[] }[]
      footnote?: string
    }
  | { kind: 'shot'; title: string; lede: string; shot: Shot }

export type ProductPage = {
  path: string
  metaTitle: string
  metaDescription: string
  crumb: string
  h1: string
  lede: string
  note: string
  shot: Shot
  blocks: Block[]
  faq: { q: string; a: string }[]
  closing: string
  related: { label: string; href: string }[]
  software?: true
}

const QUALITY_SHOT: Shot = {
  src: '/guide/calidad-en.webp',
  alt: 'Surco’s editor showing a track’s spectrum and its quality verdict',
  caption: 'The verdict, the spectrum and the figures behind it, for every track you drop in.',
  width: 1440,
  height: 867,
}

const APP_SHOT: Shot = {
  src: '/hero-app-en-1200.webp',
  alt: 'Surco with the track list, the editor and the cue editor',
  caption: 'One window for tagging, checking, converting and sending tracks to your DJ software.',
  width: 1200,
  height: 746,
}

const NOTE = 'Free. Windows and Linux too. No account.'
const FREE = {
  q: 'Is it really free?',
  a: 'Yes. No account, no subscription and no limits. Surco is open source under the GPL, and donations fund its development.',
}
const FORMATS = {
  q: 'Which formats can it check?',
  a: 'WAV, FLAC, AIFF, ALAC and MP3, plus M4A, AAC, OGG and OPUS.',
}
const SPECTRA: Block = {
  kind: 'spectra',
  title: 'What a fake looks like',
  lede: 'An MP3 throws away the highest frequencies to save space. Turn it back into FLAC or WAV and the file grows, but what was cut stays cut. The spectrum shows it as a flat ceiling.',
}

const SWITCH_STEPS: Block = {
  kind: 'steps',
  title: 'Try it on the folder you already checked',
  items: [
    { title: 'Download Surco', text: 'For macOS, Windows or Linux. No account to create.' },
    {
      title: 'Drag the folder in',
      text: 'Subfolders come in too, and the analysis starts on its own.',
    },
    {
      title: 'Filter by Doubtful',
      text: 'Only the tracks where Surco found something stay in the list.',
    },
  ],
  footnote: 'Checking changes nothing. Surco only looks and tells you what it found.',
}

export type ProductPageId =
  | 'fakeFlacDetector'
  | 'fakinTheFunkAlternative'
  | 'spekAlternative'
  | 'discogsTagger'
  | 'compare'
  | 'facts'

export const PRODUCT_PAGES: Record<ProductPageId, ProductPage> = {
  fakeFlacDetector: {
    path: '/en/fake-flac-detector',
    metaTitle: 'Free fake FLAC detector for Mac, Windows and Linux · Surco',
    metaDescription:
      'Find lossless files that came from MP3s. Surco checks whole folders, explains each verdict with the numbers it measured, then helps you replace the fakes.',
    crumb: 'Fake FLAC detector',
    h1: 'Find the FLACs that are really MP3s.',
    lede: 'Surco reads the spectrum of every track and tells you which lossless files came from a lossy source, with the numbers it measured.',
    note: NOTE,
    shot: QUALITY_SHOT,
    blocks: [
      SPECTRA,
      {
        kind: 'steps',
        title: 'Check a whole folder in three steps',
        items: [
          {
            title: 'Drag the folder in',
            text: 'Subfolders come in too. Analysis starts on its own.',
          },
          {
            title: 'Filter by Doubtful',
            text: 'Only the tracks where Surco found something stay in the list.',
          },
          {
            title: 'Open one to see why',
            text: 'The editor shows the spectrum and explains the verdict with measured numbers.',
          },
        ],
        footnote: 'Checking changes nothing. Surco only looks and tells you what it found.',
      },
      {
        kind: 'rows',
        title: 'Then fix it, in the same app',
        lede: 'Other checkers stop at the verdict. Surco keeps going.',
        items: [
          {
            title: 'Replace the fake',
            text: 'Drop in a real copy and it takes the fake’s place in rekordbox, Traktor and Engine DJ, keeping its playlists and cues.',
          },
          {
            title: 'Tag it',
            text: 'Title, artist, label and artwork from Discogs, Bandcamp, Deezer, Beatport, MusicBrainz or Apple Music.',
          },
          {
            title: 'Convert it',
            text: 'To AIFF for the CDJ or MP3 for the USB stick, with tags, artwork and Traktor cues carried over.',
          },
        ],
      },
      {
        kind: 'list',
        title: 'What it catches',
        items: [
          {
            title: 'Lossy source.',
            text: 'A FLAC, WAV or AIFF made from an MP3 or AAC.',
            tone: 'danger',
          },
          {
            title: 'Bad quality.',
            text: 'Highs cut so low that the audio came from a low-bitrate file.',
            tone: 'danger',
          },
          {
            title: 'Possibly reprocessed.',
            text: 'A suspicion, not proof, so it shows in amber.',
            tone: 'warn',
          },
          {
            title: 'Fake hi-res.',
            text: 'A “hi-res” file stretched from 44.1 kHz, cut where a 44.1 would be.',
            tone: 'neutral',
          },
          {
            title: 'Padded bit depth.',
            text: '16-bit audio stored as 24. It sounds the same, and Surco can save it as true 16-bit.',
            tone: 'neutral',
          },
        ],
      },
      {
        kind: 'compare',
        title: 'How it compares',
        products: ['Surco', 'Fakin’ The Funk?', 'Spectro', 'Spek'],
        rows: [
          {
            label: 'Price',
            cells: ['Free', 'Free up to 100 fakes, then paid', '$24.99', 'Free'],
          },
          {
            label: 'Runs on',
            cells: ['macOS, Windows, Linux', 'Windows, macOS', 'macOS', 'macOS, Windows, Linux'],
          },
          { label: 'Whole folders', cells: ['Yes', 'Yes', 'Yes', 'One file at a time'] },
          { label: 'Fixes what it finds', cells: ['Replace, tag, convert', 'No', 'No', 'No'] },
        ],
        footnote:
          'Checked on each product’s site in December 2026. Spectro adds Finder tags and rekordbox XML import, and Spek is the classic spectrogram viewer.',
      },
    ],
    faq: [
      FREE,
      {
        q: 'Can it be wrong?',
        a: 'Only Lossy source and Bad quality show in red. When the signs are weaker Surco says Possibly reprocessed, in amber, and shows the numbers so you can judge.',
      },
      { q: 'Does it upload my music?', a: 'No. The analysis runs on your computer.' },
      FORMATS,
    ],
    closing: 'Know what’s really in your library.',
    related: [
      { label: 'Fakin’ The Funk alternative', href: '/en/fakin-the-funk-alternative' },
      { label: 'Spek alternative', href: '/en/spek-alternative' },
      { label: 'Spot fake hi-res', href: '/en/use-cases/spot-fake-hi-res' },
      { label: 'Convert FLAC to AIFF', href: '/en/convert/flac-to-aiff' },
    ],
  },

  fakinTheFunkAlternative: {
    path: '/en/fakin-the-funk-alternative',
    metaTitle: 'Free Fakin’ The Funk alternative with no file limit · Surco',
    metaDescription:
      'Surco checks whole folders for fake lossless files with no 100-fake cap, on macOS, Windows and Linux, then replaces, tags and converts what it finds.',
    crumb: 'Fakin’ The Funk alternative',
    h1: 'A free alternative to Fakin’ The Funk.',
    lede: 'Surco checks your whole library for lossless files that came from MP3s, with no cap on how many fakes it finds, and then helps you fix them.',
    note: NOTE,
    shot: QUALITY_SHOT,
    blocks: [
      {
        kind: 'compare',
        title: 'Where they differ',
        products: ['Surco', 'Fakin’ The Funk?'],
        rows: [
          { label: 'Price', cells: ['Free, no limit', 'Free up to 100 fakes, then paid'] },
          {
            label: 'Runs on',
            cells: ['macOS, Windows, Linux', 'Windows, macOS, Linux through PlayOnLinux'],
          },
          { label: 'Whole folders', cells: ['Yes', 'Yes'] },
          {
            label: 'After the verdict',
            cells: ['Replace, tag and convert the track', 'A report of what it found'],
          },
        ],
        footnote: 'Checked on fakinthefunk.net in December 2026.',
      },
      {
        kind: 'rows',
        title: 'What Surco adds',
        items: [
          {
            title: 'Replace the fake',
            text: 'Drop in a real copy and it takes the fake’s place in rekordbox, Traktor and Engine DJ, keeping its playlists and cues.',
          },
          {
            title: 'Numbers behind each verdict',
            text: 'The editor shows the spectrum and the measured figures, so you see why a track was flagged.',
          },
          {
            title: 'Suspicions kept apart',
            text: 'Only Lossy source and Bad quality show in red. Possibly reprocessed shows in amber, because it is a suspicion.',
          },
          {
            title: 'Tagging and conversion',
            text: 'Tags from Discogs, Bandcamp, Beatport and more, and conversion to AIFF, WAV, FLAC, ALAC or MP3.',
          },
        ],
      },
      {
        kind: 'rows',
        title: 'When Fakin’ The Funk is the better fit',
        items: [
          {
            title: 'You only want a report',
            text: 'It is a dedicated checker with nothing else to learn, and it has been doing that one job for years.',
          },
          {
            title: 'You already own it',
            text: 'Its full version is a one-time purchase with lifetime updates.',
          },
        ],
      },
      SPECTRA,
      SWITCH_STEPS,
    ],
    faq: [
      FREE,
      {
        q: 'Can I keep using Fakin’ The Funk too?',
        a: 'Yes. Checking only reads your files, so Surco does not get in the way of other tools.',
      },
      {
        q: 'Does Surco run on Linux?',
        a: 'Yes, as an AppImage, next to macOS (Apple Silicon and Intel) and Windows.',
      },
      FORMATS,
    ],
    closing: 'Check your whole library, for free.',
    related: [
      { label: 'Fake FLAC detector', href: '/en/fake-flac-detector' },
      { label: 'Spek alternative', href: '/en/spek-alternative' },
      { label: 'All comparisons', href: '/en/compare' },
    ],
  },

  spekAlternative: {
    path: '/en/spek-alternative',
    metaTitle: 'Free Spek alternative that checks whole folders · Surco',
    metaDescription:
      'Spek shows one spectrogram at a time. Surco checks whole folders and gives each track a verdict with the numbers behind it, on Mac, Windows and Linux.',
    crumb: 'Spek alternative',
    h1: 'Spek shows the spectrum. Surco reads it for you.',
    lede: 'Open source like Spek, but Surco checks a whole folder at once and tells you which tracks came from a lossy source, so you never read spectrograms one by one.',
    note: NOTE,
    shot: QUALITY_SHOT,
    blocks: [
      {
        kind: 'compare',
        title: 'Where they differ',
        products: ['Surco', 'Spek'],
        rows: [
          { label: 'Price', cells: ['Free', 'Free'] },
          { label: 'License', cells: ['GPL-3.0', 'GPL-3.0'] },
          { label: 'Runs on', cells: ['macOS, Windows, Linux', 'macOS, Windows, Linux'] },
          { label: 'Files at a time', cells: ['Whole folders', 'One'] },
          {
            label: 'Verdict',
            cells: ['Yes, with the measured numbers', 'No, you read the spectrogram'],
          },
          { label: 'Latest release', cells: ['Every few days', 'v0.8.5, January 2023'] },
        ],
        footnote: 'Checked on spek.cc and its GitHub repository in December 2026.',
      },
      SPECTRA,
      {
        kind: 'rows',
        title: 'When Spek is the better fit',
        items: [
          {
            title: 'You want a tiny viewer',
            text: 'Spek opens one file and shows its spectrogram, and nothing else.',
          },
          {
            title: 'You prefer to judge by eye',
            text: 'Spek leaves the reading to you. Surco shows the spectrum too, next to its verdict.',
          },
        ],
      },
      SWITCH_STEPS,
    ],
    faq: [
      FREE,
      {
        q: 'Is Surco open source too?',
        a: 'Yes, under GPL-3.0 like Spek. The code is on GitHub at surco-app/surco.',
      },
      {
        q: 'Can I still see the spectrogram?',
        a: 'Yes. Every track’s spectrum is in the editor, next to the verdict and the figures behind it.',
      },
      FORMATS,
    ],
    closing: 'Let Surco read the spectrograms.',
    related: [
      { label: 'Fake FLAC detector', href: '/en/fake-flac-detector' },
      { label: 'Fakin’ The Funk alternative', href: '/en/fakin-the-funk-alternative' },
      { label: 'All comparisons', href: '/en/compare' },
    ],
  },

  discogsTagger: {
    path: '/en/discogs-tagger',
    metaTitle: 'Free Discogs tagger for DJs, with auto-match · Surco',
    metaDescription:
      'Tag tracks from Discogs, Bandcamp, Beatport and more. Surco matches whole imports on its own and writes only when title, duration and artist agree.',
    crumb: 'Discogs tagger',
    h1: 'Tags from Discogs, without typing them.',
    lede: 'Surco looks each track up on Discogs and five other catalogs, and fills in artist, album, label, catalog number and artwork in one click, or on its own.',
    note: NOTE,
    shot: {
      src: '/guide/discogs-en.webp',
      alt: 'Searching a release on Discogs inside Surco and picking the track',
      caption: 'Search a release, pick the pressing, apply.',
      width: 1440,
      height: 867,
    },
    blocks: [
      {
        kind: 'steps',
        title: 'Tag a track in three clicks',
        items: [
          {
            title: 'Search',
            text: 'Type the release name or paste a Discogs release id, and press Enter.',
          },
          {
            title: 'Pick the pressing',
            text: 'Each result shows cover, year, label, catalog number and format. The closest is flagged Suggested.',
          },
          {
            title: 'Apply',
            text: 'Surco fills in artist, album, year, genre, label, catalog number and cover art in one go.',
          },
        ],
      },
      {
        kind: 'shot',
        title: 'Or let it tag on its own',
        lede: 'Turn on Auto-match on import and every track you drop is looked up in the background. Surco compares title, duration, track number and artist, and an identical title is not enough.',
        shot: {
          src: '/guide/automatch-en.webp',
          alt: 'The Activity panel with track lookups running in the background',
          caption: 'The Activity panel explains each verdict.',
          width: 1440,
          height: 867,
        },
      },
      {
        kind: 'rows',
        title: 'Six catalogs, each for what it knows best',
        items: [
          {
            title: 'Discogs',
            text: 'Pressings, labels and catalog numbers. Your own token in Settings raises its rate limit.',
          },
          { title: 'Bandcamp', text: 'Self-released and exclusive material.' },
          {
            title: 'Beatport',
            text: 'BPM, key, mix and ISRC. Connect your account, a free one will do.',
          },
          {
            title: 'Deezer and Apple Music',
            text: 'The commercial music Discogs does not have.',
          },
          {
            title: 'MusicBrainz',
            text: 'Open data. It allows one search per second, so its results can arrive a little later.',
          },
        ],
      },
      {
        kind: 'rows',
        title: 'It respects your work',
        items: [
          {
            title: 'Never overwrites',
            text: 'Auto-match skips tracks already matched and keeps your cover art.',
          },
          {
            title: 'Asks when unsure',
            text: 'Tracks nothing confirms wait in To confirm, and you accept them from ⌘K.',
          },
          {
            title: 'Whole releases at once',
            text: 'Select an album’s tracks, search the release once, and Surco assigns each file by its duration.',
          },
        ],
      },
    ],
    faq: [
      FREE,
      {
        q: 'Do I need a Discogs account?',
        a: 'No. Discogs, Bandcamp, Deezer, MusicBrainz and Apple Music work with no account. A personal Discogs token only raises the rate limit.',
      },
      {
        q: 'Does it overwrite tags I fixed by hand?',
        a: 'Auto-match skips tracks that are already matched and keeps your cover art. Tags change only when you apply a match or one is reliable enough.',
      },
    ],
    closing: 'Stop typing tags.',
    related: [
      { label: 'Auto-tag your downloads', href: '/en/use-cases/auto-tag-downloads' },
      { label: 'BPM and key from Beatport', href: '/en/use-cases/bpm-and-key-from-beatport' },
      { label: 'Fake FLAC detector', href: '/en/fake-flac-detector' },
    ],
  },

  compare: {
    path: '/en/compare',
    metaTitle: 'Surco vs Fakin’ The Funk, Spek, Lexicon and other DJ tools',
    metaDescription:
      'A fair comparison of Surco with Fakin’ The Funk, Spectro, Spek, Lexicon, OneTagger and Mp3tag. Price, platforms, and what each one does best.',
    crumb: 'Compare',
    h1: 'How Surco compares.',
    lede: 'Prices and platforms checked on each product’s own site in December 2026, and what each tool does better than Surco.',
    note: NOTE,
    shot: APP_SHOT,
    blocks: [
      {
        kind: 'compare',
        title: 'Checking audio quality',
        products: ['Surco', 'Fakin’ The Funk?', 'Spectro', 'Spek'],
        rows: [
          {
            label: 'Price',
            cells: [
              'Free',
              'Free up to 100 fakes, then paid',
              '$24.99, first 100 tracks free',
              'Free',
            ],
          },
          {
            label: 'Runs on',
            cells: [
              'macOS, Windows, Linux',
              'Windows, macOS, Linux through PlayOnLinux',
              'macOS 13 or later',
              'macOS, Windows, Linux',
            ],
          },
          { label: 'Whole folders', cells: ['Yes', 'Yes', 'Yes', 'One file at a time'] },
          { label: 'Fixes what it finds', cells: ['Replace, tag, convert', 'No', 'No', 'No'] },
        ],
      },
      {
        kind: 'compare',
        title: 'Tagging and library tools',
        products: ['Surco', 'Lexicon', 'OneTagger', 'Mp3tag'],
        rows: [
          {
            label: 'Price',
            cells: [
              'Free',
              'Free library conversion, paid plans from $10.49 a month',
              'Free',
              '$24.99 on Mac',
            ],
          },
          {
            label: 'Runs on',
            cells: [
              'macOS, Windows, Linux',
              'macOS, Windows, Linux, plus mobile on paid plans',
              'macOS, Windows, Linux',
              'Windows, macOS',
            ],
          },
          {
            label: 'Built for',
            cells: [
              'Preparing tracks for DJ software',
              'DJ library management',
              'Tagging for DJs',
              'Editing tags of any kind',
            ],
          },
          {
            label: 'Latest release',
            cells: ['Every few days', 'Active', '1.7.0, August 2023', 'Active'],
          },
        ],
        footnote:
          'Checked on each product’s site, and on GitHub for the open-source ones, in December 2026. Prices change, so check before you buy.',
      },
      {
        kind: 'rows',
        title: 'What each does better than Surco',
        items: [
          {
            title: 'Fakin’ The Funk?',
            text: 'A dedicated checker with years of use behind it, and a one-time purchase with lifetime updates.',
          },
          {
            title: 'Spectro',
            text: 'Finder tags for the verdicts, rekordbox XML import, and a single, simple purpose.',
          },
          {
            title: 'Spek',
            text: 'A tiny viewer that opens one file and shows its spectrogram at once.',
          },
          {
            title: 'Lexicon',
            text: 'Converts whole libraries between more DJ programs, djay Pro included, and has mobile apps.',
          },
          { title: 'OneTagger', text: 'Tagging and nothing else, so there is less to learn.' },
          {
            title: 'Mp3tag',
            text: 'Edits every tag format in depth, ID3v2, MP4, OGG and FLAC among them.',
          },
        ],
      },
    ],
    faq: [
      FREE,
      {
        q: 'How was this checked?',
        a: 'On each product’s own site, and on GitHub for the open-source ones, in December 2026. Prices and features change, so check before you buy.',
      },
      {
        q: 'Something here is wrong.',
        a: 'Write to hello@vicent.io and it will be corrected.',
      },
    ],
    closing: 'See for yourself on your own library.',
    related: [
      { label: 'Fakin’ The Funk alternative', href: '/en/fakin-the-funk-alternative' },
      { label: 'Spek alternative', href: '/en/spek-alternative' },
      { label: 'Discogs tagger', href: '/en/discogs-tagger' },
      { label: 'Surco at a glance', href: '/en/facts' },
    ],
  },

  facts: {
    path: '/en/facts',
    metaTitle: 'Surco at a glance · Platforms, formats, price and privacy',
    metaDescription:
      'What Surco is, who it is for, the systems and formats it supports, its price and license, how it treats your data, and what it does not do.',
    crumb: 'Facts',
    h1: 'Surco at a glance.',
    lede: 'A free, open-source desktop app for DJs and music collectors that tags, checks, converts and organizes tracks for their DJ software.',
    note: NOTE,
    shot: APP_SHOT,
    software: true,
    blocks: [
      {
        kind: 'rows',
        title: 'Facts',
        items: [
          {
            title: 'What it does',
            text: 'Tags tracks from online catalogs, detects fake lossless files, converts between formats, edits rekordbox cues and keeps DJ libraries in sync.',
          },
          { title: 'Who it’s for', text: 'DJs and music collectors.' },
          {
            title: 'Price',
            text: 'Free. No account, no subscription, no limits. Optional donations fund development.',
          },
          {
            title: 'License',
            text: 'GPL-3.0-or-later. Source code at github.com/surco-app/surco.',
          },
          {
            title: 'Runs on',
            text: 'macOS (Apple Silicon and Intel, notarized), Windows (installer) and Linux (AppImage). It updates itself.',
          },
          {
            title: 'Languages',
            text: 'English, Spanish, German, French, Brazilian Portuguese, Japanese, Catalan and Italian.',
          },
          { title: 'Reads', text: 'WAV, FLAC, AIFF, ALAC, MP3, M4A, AAC, OGG and OPUS.' },
          { title: 'Writes', text: 'AIFF, WAV, FLAC, ALAC and MP3 (320 kbps or V0).' },
          {
            title: 'DJ software',
            text: 'rekordbox, Traktor, Engine DJ, Serato and VirtualDJ. Apple Music on macOS.',
          },
          {
            title: 'Catalogs',
            text: 'Discogs, Bandcamp, Deezer, Beatport, MusicBrainz and Apple Music.',
          },
          {
            title: 'Privacy',
            text: 'No telemetry, no account. Analysis, BPM and key detection and conversion run on your computer. Metadata searches contact only the catalogs you enable.',
          },
          {
            title: 'Install',
            text: 'From getsurco.app, or with Homebrew on macOS. Every build is published at github.com/surco-app/surco-releases.',
          },
        ],
      },
      {
        kind: 'list',
        title: 'Limits',
        items: [
          {
            title: 'macOS only.',
            text: 'The Apple Music integration and installing with Homebrew.',
            tone: 'neutral',
          },
          {
            title: 'ALAC.',
            text: 'It cannot store Traktor cue points. The other formats keep them.',
            tone: 'neutral',
          },
          {
            title: 'rekordbox USB sticks.',
            text: 'Writing one needs rekordbox closed.',
            tone: 'neutral',
          },
          {
            title: 'Automatic cues.',
            text: 'Official builds include a private cue engine. The open-source code ships a simpler one behind the same interface.',
            tone: 'neutral',
          },
        ],
      },
    ],
    faq: [
      FREE,
      {
        q: 'Does Surco send my music or library anywhere?',
        a: 'No. It has no telemetry and no account. Only metadata searches reach the catalogs you enable.',
      },
      {
        q: 'Where do I download it?',
        a: 'From getsurco.app, or on macOS with brew install --cask surco-app/surco/surco. Every build is also on GitHub.',
      },
    ],
    closing: 'Try it on your own library.',
    related: [
      { label: 'All features', href: '/en/features' },
      { label: 'Guide', href: '/en/guide' },
      { label: 'Compare', href: '/en/compare' },
      { label: 'Privacy', href: '/en/privacy' },
    ],
  },
}

// The footer carries the pages a visitor would look for by name; the alternatives are
// reached from these and from each other.
export const FOOTER_PRODUCT_PAGES: ProductPageId[] = [
  'fakeFlacDetector',
  'discogsTagger',
  'compare',
  'facts',
]
