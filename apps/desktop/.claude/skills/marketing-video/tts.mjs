import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { caseDir, FFMPEG, HERE } from './kit.mjs'

const name = process.argv[2]
const voice = process.env.SURCO_VIDEO_VOICE || 'chatterbox'
const lines = JSON.parse(readFileSync(join(HERE, 'cases', name, 'lines.json'), 'utf8'))
const dir = join(caseDir(name), 'tts')
mkdirSync(dir, { recursive: true })
const file = (line) => join(dir, `${line.id}.wav`)

if (voice === 'chatterbox') {
  const python = join(HERE, '.venv', 'bin', 'python')
  if (!existsSync(python))
    throw new Error(
      `No Chatterbox in ${join(HERE, '.venv')}: run the Setup in SKILL.md, or set SURCO_VIDEO_VOICE to a say voice`,
    )
  const jobs = join(dir, 'jobs.json')
  writeFileSync(
    jobs,
    JSON.stringify(lines.map((line, n) => ({
      text: line.say,
      wanted: [line.say, line.sub],
      out: file(line),
      seed: n + 1,
    })),),
  )
  execFileSync(python, [join(HERE, 'voice.py'), jobs, 'es'], {
    stdio: ['ignore', 'inherit', 'ignore'],
  })
} else {
  for (const line of lines)
    execFileSync('say', [
      '-v',
      voice,
      '-r',
      '185',
      '--file-format=WAVE',
      '--data-format=LEI16@22050',
      '-o',
      file(line),
      line.say,
    ])
}

const durations = {}
for (const line of lines) {
  const probe = spawnSync(FFMPEG, ['-i', file(line), '-f', 'null', '-']).stderr.toString()
  durations[line.id] = Number(probe.split('time=').at(-1).split(/\s/)[0].split(':').at(-1))
  console.log(line.id, durations[line.id])
}
writeFileSync(join(caseDir(name), 'durations.json'), JSON.stringify(durations))
