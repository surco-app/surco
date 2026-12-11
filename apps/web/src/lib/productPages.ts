// Pages written for one search intent each, in English first. Their copy lives here and
// not in the locale files because locale parity would demand all eight languages at once;
// a page moves into the locales when it is translated.

export type ProductPageId = 'fakeFlacDetector'

type Item = { title: string; text: string }
type Tone = 'danger' | 'warn' | 'neutral'

export type ProductPage = {
  path: string
  metaTitle: string
  metaDescription: string
  crumb: string
  h1: string
  lede: string
  note: string
  shot: { src: string; alt: string; caption: string }
  proof?: { title: string; lede: string }
  steps: { title: string; items: Item[]; footnote: string }
  fix: { title: string; lede: string; items: Item[] }
  catches: { title: string; items: (Item & { tone: Tone })[] }
  compare?: {
    title: string
    products: string[]
    rows: { label: string; cells: string[] }[]
    footnote: string
  }
  faq: { q: string; a: string }[]
  closing: string
  related: { label: string; href: string }[]
}

export const PRODUCT_PAGES: Record<ProductPageId, ProductPage> = {
  fakeFlacDetector: {
    path: '/en/fake-flac-detector',
    metaTitle: 'Free fake FLAC detector for Mac, Windows and Linux · Surco',
    metaDescription:
      'Find lossless files that came from MP3s. Surco checks whole folders, explains each verdict with the numbers it measured, then helps you replace the fakes.',
    crumb: 'Fake FLAC detector',
    h1: 'Find the FLACs that are really MP3s.',
    lede: 'Surco reads the spectrum of every track and tells you which lossless files came from a lossy source, with the numbers it measured.',
    note: 'Free. Windows and Linux too. No account.',
    shot: {
      src: '/guide/calidad-en.webp',
      alt: 'Surco’s editor showing a track’s spectrum and its quality verdict',
      caption: 'The verdict, the spectrum and the figures behind it, for every track you drop in.',
    },
    proof: {
      title: 'What a fake looks like',
      lede: 'An MP3 throws away the highest frequencies to save space. Turn it back into FLAC or WAV and the file grows, but what was cut stays cut. The spectrum shows it as a flat ceiling.',
    },
    steps: {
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
    fix: {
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
    catches: {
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
    compare: {
      title: 'How it compares',
      products: ['Surco', 'Fakin’ The Funk?', 'Spectro', 'Spek'],
      rows: [
        { label: 'Price', cells: ['Free', 'Free up to 100 fakes, then €18.49', '$24.99', 'Free'] },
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
    faq: [
      {
        q: 'Is it really free?',
        a: 'Yes. No account, no subscription and no limit on how many files you check. Surco is open source under the GPL.',
      },
      {
        q: 'Can it be wrong?',
        a: 'Only Lossy source and Bad quality show in red. When the signs are weaker Surco says Possibly reprocessed, in amber, and shows the numbers so you can judge.',
      },
      {
        q: 'Does it upload my music?',
        a: 'No. The analysis runs on your computer.',
      },
      {
        q: 'Which formats can it check?',
        a: 'WAV, FLAC, AIFF, ALAC and MP3, plus M4A, AAC, OGG and OPUS.',
      },
    ],
    closing: 'Know what’s really in your library.',
    related: [
      { label: 'Check the quality of a download', href: '/en/use-cases/check-audio-quality' },
      { label: 'Spot fake hi-res', href: '/en/use-cases/spot-fake-hi-res' },
      { label: 'Convert FLAC to AIFF', href: '/en/convert/flac-to-aiff' },
    ],
  },
}
