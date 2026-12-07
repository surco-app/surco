import { createRequire } from 'node:module'
import { execFileSync } from 'node:child_process'
import { mkdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative, resolve } from 'node:path'
const ffmpeg = createRequire(resolve(import.meta.dirname, '../../../../../../package.json'))('ffmpeg-static')
const root = join(process.env.WORST_DIR ?? '/tmp/surco-worst-case', 'fx')
const base = resolve(root, 'player')
// This script deletes `base` and everything under it, so it only runs inside a temporary folder.
const temporary = [tmpdir(), realpathSync(tmpdir()), '/tmp', '/private/tmp'].map((t) => resolve(t))
if (!temporary.some((t) => !relative(t, base).startsWith('..') && relative(t, base) !== '')) {
  throw new Error(`refusing to delete ${base}: it is not under a temporary folder`)
}
const music = join(base, 'music')
rmSync(base, { recursive: true, force: true })
mkdirSync(music, { recursive: true })

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const MINOR_FROM = 12
const keyIdx = { '8A': MINOR_FROM + 9, '11B': 4, '4A': MINOR_FROM + 5, '6A': MINOR_FROM + 7, '9B': 11, '1A': MINOR_FROM + 8 }

const cue = (n, name, ms, type = 0) =>
  `<CUE_V2 NAME="${esc(name)}" DISPL_ORDER="0" TYPE="${type}" START="${ms}" LEN="0.000000" REPEATS="-1" HOTCUE="${n}"></CUE_V2>`
const gridCue = (bpm, ms = 120) =>
  `<CUE_V2 NAME="AutoGrid" DISPL_ORDER="0" TYPE="4" START="${ms}" LEN="0.000000" REPEATS="-1" HOTCUE="0"><GRID BPM="${bpm}"></GRID></CUE_V2>`

const longCueNames = [
  'Intro con la voz de Kenny Larkin entrando sobre el bombo',
  'Primer break largo con pad',
  'Drop principal (bajo)',
  'Cuchillada de hi-hats',
  'Vocal hook: «Can you feel it»',
  'Break 2 — strings',
  'Última subida antes del cierre',
  'Outro largo para mezclar con la siguiente pista',
]

const T = {
  long: {
    file: '01-strings-of-life.mp3', secs: 372,
    title: 'Strings of Life (Derrick May & Carl Craig Re-Edit - Extended Unreleased Club Dub Mix) [2024 Remaster]',
    artist: 'Rhythim Is Rhythim feat. Kenny Larkin, Juan Atkins, Kevin Saunderson, Blake Baxter & Eddie Fowlkes',
    genre: 'Detroit Techno', key: '8A', bpm: 126.42, cover: 'square',
    cues: longCueNames.slice(0, 7).map((n, i) => cue(i + 1, n, 8000 + i * 40000)), grid: 126.42,
  },
  one: { file: '02-u.mp3', secs: 214, title: 'U', artist: 'Jo', genre: 'House', key: '11B', bpm: 124, cover: 'square', cues: [cue(1, 'In', 4000)], grid: 124 },
  cjk: {
    file: '03-cjk.mp3', secs: 290,
    title: '夜明けのダンスフロアで踊り続ける私たちの永遠のメロディー（エクステンデッド・ミックス）',
    artist: '坂本龍一・細野晴臣・高橋幸宏', genre: 'テクノ', key: '4A', bpm: 128, cover: 'wide', cues: [cue(1, '導入', 3000), cue(2, 'サビ', 90000)], grid: 128,
  },
  rtl: {
    file: '04-rtl.mp3', secs: 305, title: 'ليلة في القاهرة (ريمكس ممتد)', artist: 'عمرو دياب وفرقة القاهرة الموسيقية',
    genre: 'شعبي', key: '9B', bpm: 122, cover: null, cues: [cue(1, 'بداية', 2000)], grid: 122,
  },
  emoji: {
    file: '05-emoji.mp3', secs: 240, title: '🔥 Fuego 🔥 (VIP Mix) 👩🏽‍💻', artist: '👩🏽‍💻 DJ Priya', genre: 'Latin', key: '6A', bpm: 100, cover: 'square',
    cues: [cue(1, '🔥', 1000)], grid: 100,
  },
  noArtist: { file: '06-no-artist.mp3', secs: 200, title: 'Untitled Dub', artist: '', genre: 'Dub', key: '8A', bpm: 126, cover: 'square', cues: [cue(1, 'A', 1000)], grid: 126 },
  noGenre: { file: '07-no-genre.mp3', secs: 200, title: 'Windowlicker', artist: 'Aphex Twin', genre: '', key: '4A', bpm: 127, cover: 'square', cues: [cue(1, 'A', 1000)], grid: 127 },
  noKey: { file: '08-no-key.mp3', secs: 200, title: 'Spastik', artist: 'Plastikman', genre: 'Minimal', key: null, bpm: 125, cover: 'square', cues: [cue(1, 'A', 1000)], grid: 125 },
  bpm0: { file: '09-bpm-0.mp3', secs: 200, title: 'Born Slippy (Nuxx)', artist: 'Underworld', genre: 'Trance', key: '9B', bpm: 0, cover: 'square', cues: [], grid: null },
  bpm300: { file: '10-bpm-300.mp3', secs: 180, title: 'Energy Flash (Hardcore Speed Edit)', artist: 'Joey Beltram', genre: 'Hardcore', key: '8A', bpm: 300, cover: 'square', cues: [cue(1, 'A', 1000)], grid: 300 },
  bpm59: { file: '11-bpm-59.mp3', secs: 200, title: 'Halftime Pray', artist: 'Tina Cousins', genre: 'Downtempo', key: '8A', bpm: 59.99, cover: 'square', cues: [cue(1, 'A', 1000)], grid: 59.99 },
  set: {
    file: '12-set.mp3', secs: 7980, title: 'Live at Fabric London, Closing Set (Part 1 of 3)', artist: 'Ricardo Villalobos',
    genre: 'Minimal', key: '9B', bpm: 124.5, cover: 'square', cues: [cue(1, 'Opening', 60000), cue(2, 'Peak', 3600000)], grid: 124.5,
  },
  jingle: { file: '13-jingle.mp3', secs: 4, title: 'Radio ID', artist: 'Surco FM', genre: 'Jingle', key: null, bpm: 120, cover: null, cues: [], grid: null },
  bare: { file: '14-bare.mp3', secs: 220, title: 'No cues no grid', artist: 'Anonymous', genre: 'House', key: '11B', bpm: 124, cover: 'square', cues: [], grid: null },
  missing: { file: '15-gone.mp3', secs: 200, title: 'File that no longer exists', artist: 'Lost Tapes', genre: 'House', key: '8A', bpm: 126, cover: 'square', cues: [], grid: null, missing: true },
  huge: {
    file: '17-huge.mp3', secs: 240, title: `HUGE ${'Titulo interminable de una pista de prueba '.repeat(7)}`.slice(0, 300),
    artist: `HUGE ${'Artista con un nombre larguisimo '.repeat(9)}`.slice(0, 300), genre: 'House', key: '8A', bpm: 126, cover: 'square',
    cues: [cue(1, `HUGE ${'nombre de cue '.repeat(22)}`.slice(0, 300), 1000), cue(2, 'B', 2000)], grid: 126,
  },
  feat: {
    file: '16-feat.mp3', secs: 260, title: 'Pray (Original Extended Club Mix)',
    artist: 'Tina Cousins feat. Ice MC, Haddaway, Snap!, Corona & La Bouche', genre: 'Eurodance', key: '8A', bpm: 132, cover: 'square', cues: [cue(1, 'A', 1000)], grid: 132,
  },
  d1: { file: 'd1.mp3', secs: 200, title: 'Pray', artist: 'Tina Cousins', genre: 'Trance', key: '8A', bpm: 126, cover: 'square', cues: [cue(1, 'Drop', 30000)], grid: 126 },
  d2: { file: 'd2.mp3', secs: 220, title: 'Strings of Life', artist: 'Rhythim Is Rhythim', genre: 'Techno', key: '11B', bpm: 124, cover: 'square', cues: [cue(1, 'Drop', 30000)], grid: 124 },
  d3: { file: 'd3.mp3', secs: 240, title: 'Windowlicker', artist: 'Aphex Twin', genre: 'IDM', key: '4A', bpm: 128, cover: 'square', cues: [cue(1, 'Drop', 30000)], grid: 128 },
  d4: { file: 'd4.mp3', secs: 230, title: 'Spastik', artist: 'Plastikman', genre: 'Minimal', key: '6A', bpm: 130, cover: 'square', cues: [cue(1, 'Drop', 30000)], grid: 130 },
  d5: { file: 'd5.mp3', secs: 250, title: 'Born Slippy', artist: 'Underworld', genre: 'Trance', key: '9B', bpm: 132, cover: 'square', cues: [cue(1, 'Drop', 30000)], grid: 132 },
  d6: { file: 'd6.mp3', secs: 210, title: 'Energy Flash', artist: 'Joey Beltram', genre: 'Techno', key: '1A', bpm: 134, cover: 'square', cues: [cue(1, 'Drop', 30000)], grid: 134 },
}

const makeFile = (t) => {
  const out = join(music, t.file)
  const bare = t.cover ? join(base, `bare-${t.file}`) : out
  const args = ['-y', '-f', 'lavfi', '-i', `sine=frequency=220:duration=${t.secs}:sample_rate=44100`, '-ac', '1', '-b:a', t.secs > 600 ? '8k' : '64k', '-id3v2_version', '3']
  const tags = { title: t.title, artist: t.artist, genre: t.genre, TKEY: t.key ?? '' }
  for (const [k, v] of Object.entries(tags)) if (v) args.push('-metadata', `${k}=${v}`)
  args.push(bare)
  execFileSync(ffmpeg, args, { stdio: 'ignore' })
  if (!t.cover) return
  const jpg = join(base, `cover-${t.cover}.jpg`)
  execFileSync(ffmpeg, ['-y', '-f', 'lavfi', '-i', `color=c=orange:s=${t.cover === 'wide' ? '800x200' : '300x300'}`, '-frames:v', '1', jpg], { stdio: 'ignore' })
  execFileSync(ffmpeg, ['-y', '-i', bare, '-i', jpg, '-map', '0:a', '-map', '1:v', '-c', 'copy', '-id3v2_version', '3', '-disposition:v', 'attached_pic', out], { stdio: 'ignore' })
  rmSync(bare)
}

const dir = `/:${music.replace(/^\//, '').split('/').join('/:')}/:`
const entryOf = (t) => {
  const tempo = t.bpm === null ? '' : `<TEMPO BPM="${t.bpm.toFixed(6)}" BPM_QUALITY="100.000000"></TEMPO>`
  const key = t.key ? `<MUSICAL_KEY VALUE="${keyIdx[t.key]}"></MUSICAL_KEY>` : ''
  const cues = t.cues.join('') + (t.grid ? gridCue(t.grid) : '')
  return `<ENTRY TITLE="${esc(t.title)}" ARTIST="${esc(t.artist)}"><LOCATION DIR="${esc(dir)}" FILE="${esc(t.file)}" VOLUME="Macintosh HD" VOLUMEID="v"></LOCATION><INFO PLAYTIME="${Math.round(t.secs)}" PLAYTIME_FLOAT="${t.secs}.0" GENRE="${esc(t.genre)}" IMPORT_DATE="2026/1/1"></INFO>${tempo}${key}${cues}</ENTRY>`
}
const keyOf = (t) => `Macintosh HD${dir}${t.file}`
let uuid = 0
const playlist = (name, tracks) =>
  `<NODE TYPE="PLAYLIST" NAME="${esc(name)}"><PLAYLIST ENTRIES="${tracks.length}" TYPE="LIST" UUID="p${uuid++}">${tracks
    .map((t) => `<ENTRY><PRIMARYKEY TYPE="TRACK" KEY="${esc(keyOf(t))}"></PRIMARYKEY></ENTRY>`)
    .join('')}</PLAYLIST></NODE>`
const folder = (name, children) =>
  `<NODE TYPE="FOLDER" NAME="${esc(name)}"><SUBNODES COUNT="${children.length}">${children.join('')}</SUBNODES></NODE>`

const all = Object.values(T)
for (const t of all) if (!t.missing) makeFile(t)

const demo = [T.d1, T.d2, T.d3, T.d4, T.d5, T.d6]
const worst = [T.long, T.one, T.cjk, T.rtl, T.emoji, T.noArtist, T.noGenre, T.noKey, T.bpm0, T.bpm300, T.bpm59, T.set, T.jingle, T.bare, T.missing, T.feat, T.huge]
const sets = folder('Sets', [
  playlist('Fabric 1', [T.long, T.cjk, T.one, T.feat]),
  playlist('Fabric 2', [T.long, T.cjk, T.rtl]),
  playlist('Fabric 3', [T.long, T.cjk, T.emoji]),
])
const nml = `<?xml version="1.0" encoding="UTF-8" standalone="no" ?>\n<NML VERSION="20"><HEAD COMPANY="www.native-instruments.com" PROGRAM="Traktor"></HEAD><COLLECTION ENTRIES="${all.length}">${all.map(entryOf).join('')}</COLLECTION><PLAYLISTS>${folder('$ROOT', [
  playlist('Demo', demo),
  playlist('Worst', worst),
  playlist('Empty', []),
  playlist('One', [T.d1]),
  sets,
])}</PLAYLISTS></NML>`
writeFileSync(join(base, 'collection.nml'), nml)
writeFileSync(join(base, 'tracks.json'), JSON.stringify(Object.fromEntries(Object.entries(T).map(([k, t]) => [k, { path: join(music, t.file), title: t.title }])), null, 1))
console.log('ok', base)
