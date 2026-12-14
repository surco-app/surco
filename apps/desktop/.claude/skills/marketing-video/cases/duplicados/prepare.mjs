import { execFileSync } from 'node:child_process'
import { mkdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { caseDir, FFMPEG, MUSIC } from '../../kit.mjs'

// A DJ folder with a worse copy of three tracks, and a Serato library that lists every file
// and keeps the worse copies in its crates. It lives under its own home, which the session
// passes as HOME, so the app reads this Serato library and never the real one.
mkdirSync(caseDir('duplicados'), { recursive: true })
const base = realpathSync(caseDir('duplicados'))
const home = join(base, 'pristine')
const music = join(home, 'Music', 'DJ')
rmSync(home, { recursive: true, force: true })
mkdirSync(music, { recursive: true })

const TRACKS = [
  ['Stimulant DJs', 'Hoover Time', 'Stimulant DJs/Hoover Time/Hoover Time (Original Mix).wav', true],
  ['Klubbheads', 'Discohopping', "Klubbheads/Discohopping/Discohopping (Klubbheads Euro Mix).wav", true],
  ['Tina Cousins', 'Pray', 'Tina Cousins/Pray/Pray (W.I.P. In The Church Mix).wav', true],
  ['Clublanders', 'Set Us Free', 'Clublanders/Set Us Free/Set Us Free (Z1 Vocal).wav', false],
  ['Bad Habit Boys', 'Weekend', 'Bad Habit Boys/Weekend/Weekend (C.J. Stone And George D. Clubbmix).wav', false],
  ['KayCee', 'Millennium Stringz', 'KayCee/Millennium Stringz/Millennium Stringz (Club Mix).wav', false],
]

const tags = (artist, title) => ['-metadata', `artist=${artist}`, '-metadata', `title=${title}`]
const files = []
const worse = []
for (const [artist, title, from, dup] of TRACKS) {
  const name = `${artist} - ${title}`
  const aiff = join(music, `${name}.aiff`)
  execFileSync(FFMPEG, ['-v', 'error', '-y', '-i', join(MUSIC, from), '-map', '0:a', '-map_metadata', '-1',
    '-c:a', 'pcm_s16be', '-write_id3v2', '1', ...tags(artist, title), aiff])
  files.push(aiff)
  if (!dup) continue
  const mp3 = join(music, `${name} (1).mp3`)
  execFileSync(FFMPEG, ['-v', 'error', '-y', '-i', aiff, '-map', '0:a', '-map_metadata', '-1',
    '-c:a', 'libmp3lame', '-b:a', '128k', ...tags(artist, title), mp3])
  files.push(mp3)
  worse.push(mp3)
}

const utf16be = (text) => {
  const bytes = Buffer.alloc(text.length * 2)
  for (let i = 0; i < text.length; i++) bytes.writeUInt16BE(text.charCodeAt(i), i * 2)
  return bytes
}
const frame = (tag, body) => {
  const head = Buffer.alloc(8)
  head.write(tag, 0, 'latin1')
  head.writeUInt32BE(body.length, 4)
  return Buffer.concat([head, body])
}
// Paths in the home library are stored from "/" without the slash. They are written for
// where record.mjs copies this folder, so the library points at the files the take uses.
const live = join(base, 'home')
const stored = (file) => file.replace(home, live).replace(/^\//, '')
const serato = join(home, 'Music', '_Serato_')
mkdirSync(join(serato, 'Subcrates'), { recursive: true })
const added = String(Math.floor(Date.now() / 1000) - 30 * 86400)
writeFileSync(
  join(serato, 'database V2'),
  Buffer.concat([
    frame('vrsn', utf16be('2.0/Serato Scratch LIVE Database')),
    ...files.map((f) =>
      frame('otrk', Buffer.concat([
        frame('ttyp', utf16be(f.endsWith('.mp3') ? 'mp3' : 'aiff')),
        frame('pfil', utf16be(stored(f))),
        frame('tadd', utf16be(added)),
      ])),
    ),
  ]),
)
const crate = (name, tracks) =>
  writeFileSync(
    join(serato, 'Subcrates', `${name}.crate`),
    Buffer.concat([
      frame('vrsn', utf16be('1.0/Serato ScratchLive Crate')),
      ...tracks.map((f) => frame('otrk', frame('ptrk', utf16be(stored(f))))),
    ]),
  )
crate('Bodas', [worse[0], files[6], worse[1], files[7]])
crate('Remember', [worse[2], files[8]])
console.log(files.length, 'files')
