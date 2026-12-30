import { emptyMetadata } from '../../../../../src/shared/metadata'
import type { SpectrumVerdict, TrackMetadata } from '../../../../../src/shared/types'
import type { RowFit } from '../../../../../src/renderer/src/hooks/useFitScores'
import type { DuplicateRank } from '../../../../../src/renderer/src/lib/duplicateRanks'
import type { GridNote } from '../../../../../src/renderer/src/lib/gridNote'
import type { SideRowInfo } from '../../../../../src/renderer/src/lib/sideRows'
import type { TrackItem } from '../../../../../src/renderer/src/types'

export interface ListData {
  tracks: TrackItem[]
  positions: number[]
  plays: Map<string, number>
  added: Map<string, number>
  sides: Map<string, SideRowInfo>
  notes: Map<string, GridNote[]>
  duplicates: Map<string, DuplicateRank>
  fits: Map<string, RowFit>
  played: Set<string>
  backups: Map<string, number>
  matching: Set<string>
  unsavedCues: Set<string>
}

const verdict = (over: Partial<SpectrumVerdict>): SpectrumVerdict =>
  ({ cutoffHz: 22000, sampleRateHz: 44100, processed: false, hasKnee: false, ...over }) as SpectrumVerdict
const GOOD = verdict({})
const BAD = verdict({ cutoffHz: 15800, hasKnee: true })

type Row = Partial<Omit<TrackItem, 'meta'>> & {
  file?: string
  meta?: Partial<TrackMetadata>
  plays?: number
  added?: string
  note?: GridNote[]
  duplicate?: DuplicateRank
  side?: SideRowInfo
  fit?: RowFit
  marks?: boolean
}

const art = (w: number, h: number, body: string): string =>
  `data:image/svg+xml;utf8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">${body}</svg>`)}`
const cover = (a: string, b: string): string =>
  art(300, 300, `<rect width="300" height="300" fill="${a}"/><circle cx="150" cy="150" r="90" fill="${b}"/>`)

function build(rows: Row[], firstPosition = 1): ListData {
  const data: ListData = {
    tracks: [], positions: [], plays: new Map(), added: new Map(), sides: new Map(), notes: new Map(),
    duplicates: new Map(), fits: new Map(), played: new Set(), backups: new Map(), matching: new Set(),
    unsavedCues: new Set(),
  }
  rows.forEach((row, i) => {
    const { file = `${i}.aiff`, meta, plays, added, note, duplicate, side, fit, marks, ...rest } = row
    const id = rest.id ?? `t${i}`
    const inputPath = `/music/${file}`
    data.tracks.push({
      id, inputPath, fileName: file.replace(/\.[^.]+$/, ''), query: '', status: 'idle',
      listLabel: meta?.title?.trim() || file.replace(/\.[^.]+$/, ''),
      ...rest,
      meta: { ...emptyMetadata(), ...meta },
    } as TrackItem)
    data.positions.push(firstPosition + i)
    if (plays !== undefined) data.plays.set(id, plays)
    if (added) data.added.set(id, Date.parse(added))
    if (note) data.notes.set(id, note)
    if (duplicate) data.duplicates.set(id, duplicate)
    if (side) data.sides.set(id, side)
    if (fit) data.fits.set(id, fit)
    if (marks) {
      data.played.add(inputPath)
      data.backups.set(inputPath, Date.parse('2026-12-28T23:59:00'))
      data.matching.add(id)
      data.unsavedCues.add(id)
    }
  })
  return data
}

const DEMO: Row[] = [
  ['Pray', 'Tina Cousins', '8A', '133', '1998', 'Trance', 'Killing Time'],
  ['Strings of Life', 'Rhythim Is Rhythim', '11B', '126', '1987', 'Techno', 'Innovator'],
  ['Windowlicker', 'Aphex Twin', '4A', '123', '1999', 'IDM', 'Windowlicker'],
  ['Spastik', 'Plastikman', '6A', '130', '1993', 'Techno', 'Sheet One'],
  ['Born Slippy', 'Underworld', '9B', '140', '1995', 'House', 'Trainspotting'],
  ['Energy Flash', 'Joey Beltram', '1A', '125', '1990', 'Techno', 'Vol. 1'],
].map(([title, artist, key, bpm, year, genre, album], i) => ({
  file: `${title}.aiff`,
  embeddedCover: cover(['#7aa2f7', '#9ece6a', '#e0af68', '#bb9af7', '#f7768e', '#7dcfff'][i], '#1a1b26'),
  duration: 300 + i * 17,
  spectrum: GOOD,
  lufs: -9.4 + i / 10,
  meta: { title, artist, key, bpm, year, genre, album, trackNumber: String(i + 1), rating: String((i % 5) + 1), publisher: 'Warp', comment: 'Peak time' },
  plays: 12 + i,
  added: `2026-11-1${i}`,
  fit: { score: 90 - i * 7, shift: 0, keyFit: 'fits' },
}))

const WORST: Row[] = [
  {
    file: '01 - strings.flac',
    embeddedCover: art(4000, 200, '<rect width="4000" height="200" fill="#f7768e"/><rect x="1900" width="200" height="200" fill="#fff"/>'),
    duration: 754, lufs: -23.7, spectrum: BAD, marks: true, autoMatched: true, matchConfidence: 0.96,
    meta: {
      title: 'Strings of Life (Derrick May & Carl Craig Re-Edit - Extended Unreleased Dub Version) [Remastered 2026]',
      artist: 'Rhythim Is Rhythim feat. Kenny Larkin, Juan Atkins, Kevin Saunderson & Blake Baxter',
      key: '10A', bpm: '126.004', year: '2004-03-12', genre: 'Techno (Peak Time / Driving); Detroit; Electronic',
      album: 'Innovator: Soundtrack for the Tenth Planet (30th Anniversary Deluxe Edition)', trackNumber: '01', rating: '5',
      publisher: 'Transmat / Network Records under exclusive license', remixArtist: 'Derrick May, Carl Craig', mixName: 'Extended Unreleased Dub Version',
      comment: 'bought at hard wax\n10A - Energy 7 - peak, do not play before 3am',
    },
    plays: 12843, added: '2026-12-30',
    note: [{ text: '−212,5 ms', title: 'La rejilla va tarde' }],
    duplicate: { rank: 'worse', count: 2, identical: false, reason: 'transcode' },
    fit: { score: 100, shift: 0.032, keyFit: 'fits', vocal: true, history: 'saved' },
  },
  { file: '02.mp3', duration: 1, lufs: -0.1, spectrum: GOOD, meta: { title: 'U', artist: 'Jo', key: 'Ebm/D#m', bpm: '99.5', year: '0', genre: 'IDM', trackNumber: '1', rating: '1' }, plays: 1, added: '1970-01-01', fit: { score: 4, shift: -0.12, keyFit: 'clashes', vocal: false } },
  {
    file: '03.wav', duration: 37384, lufs: -14.2, analyzing: true,
    embeddedCover: art(200, 4000, '<rect width="200" height="4000" fill="#9ece6a"/><rect y="1900" width="200" height="200" fill="#000"/>'),
    meta: { title: 'Live at Fabric London, 10 Hour Closing Set (Part 1 of 3)', artist: 'Ricardo Villalobos', key: 'F# minor / Gb minor', bpm: '1284', year: 'Late 1980s (recorded), 2019 (issued)', genre: 'Minimal', album: 'Fabric', trackNumber: 'Side A, track 3', rating: '4' }, plays: 0, added: '2026-01-02',
  },
  { file: '04.mp3', duration: 361, lufs: -8, spectrum: GOOD, matchReview: { confidence: 0.6 } as never, matchConfidence: 0.6, meta: { title: 'ليلة في القاهرة (ريمكس ممتد)', artist: 'عمرو دياب وفرقة القاهرة الموسيقية', key: '11B', bpm: '122', year: '2001', genre: 'موسيقى إلكترونية شرقية', album: 'ليالي القاهرة', trackNumber: 'A1', rating: '3' }, plays: 104 },
  { file: '01-unknown_artist-untitled_track-vinyl_rip_24bit_96khz_final_FINAL_v2.flac', duration: 402, spectrum: verdict({ cutoffHz: 9000, damaged: true } as never), analyzeFailed: true, meta: {}, note: [{ text: 'Rejilla de otro audio', title: 'Rejilla de otro audio', icon: true }, { text: '+15 ms', title: 'La rejilla va pronto' }] },
  { file: '06.opus', duration: 333, spectrum: verdict({ silent: true } as never), meta: { title: 'Đêm Trắng Sài Gòn (Ngọc Hân Rework)', artist: 'Đặng Thị Ngọc Hân', key: 'Ab minor / G# minor', bpm: '0', genre: 'Tanzmusikproduktionsgemeinschaft', album: 'Ễ Ộ Ậ', rating: '2', year: '2020', trackNumber: '101' }, status: 'error', error: 'ffmpeg exited with code 1' },
  { file: 'side-a.flac', id: 'side', duration: 1512, meta: { title: 'Rip de vinilo, Global Underground 013: Sasha, Ibiza (Cara A, 1999, prensado inglés original)', artist: '' }, side: { side: { count: 1284, collapsed: false } } },
  { file: 'side-a 01 Xpander.flac', id: 's1', duration: 402, spectrum: GOOD, marks: true, autoMatched: true, meta: { title: 'Xpander (Extended Version For The Main Room, Unreleased Acetate Mix)', artist: 'Sasha & Emerson, Nick Warren and The Light', key: '12B', bpm: '132', year: '1999-06-14', genre: 'Progressive House', album: 'Global Underground 013', trackNumber: '1' }, note: [{ text: '−212,5 ms', title: 'La rejilla va tarde' }], side: { within: 'side', own: true }, plays: 1000 },
  { file: 'side-a 02 X.flac', id: 's2', duration: 402, meta: { title: 'X', artist: '' }, side: { within: 'side', own: false } },
  { file: '09.mp3', duration: 6, spectrum: GOOD, meta: { title: 'Untitled', artist: 'Tanzmusikproduktionsgemeinschaftsveranstaltungen', key: '12A', genre: '🔥', album: '   ', year: '1999' }, plays: 3, note: [{ text: '12,1 s', title: '12,1 s de silencio al inicio', side: 'start', soft: true }, { text: '8,4 s', title: '8,4 s de silencio al final', side: 'end', soft: true }] },
  { file: '10.aiff', duration: undefined, status: 'processing', stage: 'converting', meta: { title: '🔥 Fuego 🔥 (VIP Mix)', artist: '👩🏽‍💻 DJ Priya', key: '3A' } } as Row,
  { file: '11.aiff', metaFileMissing: true, metaReadFailed: true, duration: 200, meta: { title: '<b>Bass</b> &amp; **Drop**', artist: 'Line one\nLine two', key: '5A', genre: 'Drum & Bass' } },
  { file: '12.m4a', loadingMeta: true, meta: {} },
  { file: '13.wav', duration: 180, meta: { title: 'Intro', artist: 'Various Artists', album: 'Now That\'s What I Call Music! 100', genre: 'Pop', year: '2018' } },
]

export const DATASETS: Record<string, () => ListData> = {
  demo: () => build(DEMO),
  worst: () => build(WORST, 12338),
  empty: () => build([]),
  one: () => build([{ ...DEMO[0], plays: 1 }]),
  many: () => build(Array.from({ length: 1000 }, (_, i) => ({ ...WORST[i % WORST.length], id: `m${i}`, side: undefined })), 1),
}
