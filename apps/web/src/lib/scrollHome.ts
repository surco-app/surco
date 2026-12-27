// Drives the scroll home. The markup is React's and never changes after the first render; this
// only moves it, once per frame at most, from where each section stands on screen.

import type { Recording } from './scrollHomeRecordings'

export const PROGRAMS = [
  { name: 'Engine DJ', file: 'engine' },
  { name: 'Traktor', file: 'traktor' },
  { name: 'Serato', file: 'serato' },
  { name: 'VirtualDJ', file: 'virtualdj' },
] as const

type Crate = readonly { tags: readonly string[] }[]
type Shot = { x: number; y: number; near: number }
type Patch = [image: ImageBitmap, x: number, y: number, width: number, height: number]

// Who gets the still page: anyone who asked for less motion, and a phone on its side, whose
// screen is too short to hold a scene in place.
export const STILL = '(prefers-reduced-motion: reduce), (max-height: 520px)'

const PHONE_WIDTH = 820
const HEADER = 64

export const clamp = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v))
export const seg = (p: number, a: number, b: number) => clamp((p - a) / (b - a))
const smooth = (t: number) => t * t * (3 - 2 * t)
const mix = (a: number, b: number, t: number) => a + (b - a) * t
const FRAME = 1000 / 60
// The share of the way to cover in this many milliseconds, when rate is the share of a 60 Hz frame.
export const ease60 = (rate: number, ms: number) => 1 - (1 - rate) ** (ms / FRAME)
const density = () => Math.min(devicePixelRatio || 1, 3)
// The same limits as the stylesheet's two phone queries. The hero also asks for a portrait
// screen: on its side a phone has no room for the app to grow taller than it already is.
const isSmall = () => innerWidth <= PHONE_WIDTH
const isPhone = () => isSmall() && innerWidth <= innerHeight

// The app was captured at 4320 px wide. The hero's canvas holds the screen's exact pixels and
// paints the piece the camera looks at, so coming closer shows more capture instead of
// stretching it.
const FW = 4320
const FH = 2682

const STATE_AT = [0, 0.317, 0.395, 0.464, 0.567, 0.61, 0.653, 0.773, 0.79, 0.808, 0.833]

// [progress, focus x, focus y, closeness from 0 to 1]
// biome-ignore format: a table of measurements
const CAMERA = [
  [0.24, 0.5, 0.5, 0], [0.3, 0.2, 0.68, 1], [0.326, 0.2, 0.68, 1], [0.378, 0.45, 0.3, 1],
  [0.498, 0.45, 0.3, 1], [0.558, 0.8, 0.22, 1], [0.704, 0.8, 0.22, 1], [0.756, 0.8, 0.95, 1],
  [0.851, 0.8, 0.95, 1], [0.91, 0.5, 0.5, 0], [1, 0.5, 0.5, 0],
]

// The parts of the window that float, on a 1800 x 1117.5 grid: [x, y, width, height, lift].
// biome-ignore format: a table of measurements
const PIECES = [
  [112, 10, 550, 40, 90], [7, 72, 80, 60, 130],
  ...[233, 336, 438, 541, 643, 746, 848, 951].map((y, i) => [105, y, 461, 100, [330, 300, 268, 236, 190, 146, 102, 58][i]]),
  [596, 70, 435, 40, 330], [596, 180, 435, 76, 290], [596, 261, 424, 40, 255], [596, 303, 424, 40, 225],
  [596, 345, 424, 41, 195], [596, 402, 435, 76, 155], [596, 493, 435, 76, 110], [596, 584, 435, 56, 65],
  [1077, 130, 140, 140, 300], [1230, 184, 450, 80, 286], [1071, 1050, 699, 50, 60],
]
// The form's boxes: [y, lift, width when it is not the whole column].
const FIELDS = [
  [323, 262],
  [376, 236],
  [428, 210, 100],
  [481, 184],
  [574, 150],
  [627, 124, 100],
  [679, 98],
]
// Until this much of the hero has scrolled the window is still coming together.
const JOIN = 0.22
// Where the open window rests: [x, y, size, turns]. Desktop, then phone.
const POSE = [
  [0.31, 0.11, 1.12, 46, 0, -43],
  [0.14, 0.28, 1.05, 52, 0, -32],
]

// The real cue editor. The wave is a strip of three captures in a row running under the
// playhead; the rest are whole captures of each step. In the capture's pixels.
const EDITOR_WIDTH = 4320
const WAVE_TOP = 582
const WAVE_HEIGHT = 1176
const RUN = 4102
// The one capture with no words in it, so every language shares it.
const WAVE = '/portada/onda.avif'
const ZONE_TOP = [0, 540, 1770]
const PHONE_ZONE_TOP = [0, 585, 1750]
const STEPS: [number, string][] = [
  [0.42, 'uno'],
  [0.56, 'lejos1'],
  [0.64, 'lejos2'],
  [0.74, 'dos0'],
  [0.84, 'dos'],
]
export const CUE_ART = [
  'base',
  'onda',
  'uno',
  ...Array.from({ length: 8 }, (_, i) => `t${i + 1}`),
  'drop',
  'lejos1',
  'lejos2',
  'dos0',
  'dos',
]

// Names a recording by its boxes, so a new one changes the address of its frames by itself. A
// browser that kept the previous frames would stretch them into boxes that are not theirs.
export function takeOf(recording: Recording) {
  let hash = 0
  for (const char of JSON.stringify(recording.steps))
    hash = (Math.imul(hash, 31) + char.charCodeAt(0)) | 0
  return (hash >>> 0).toString(36)
}

// The page asks for the first frame while it is being parsed, long before this file runs. One
// character apart and the browser would download it twice.
export const heroFrame = (dir: string, recording: Recording, name: string) =>
  `${dir}/hero/${name}.avif?v=${takeOf(recording)}`

// The last entry of a table sorted by its first column that p has reached.
export function reached<T extends readonly [number, ...unknown[]]>(table: T[], p: number) {
  return table.reduce<T | undefined>((last, step) => (p >= step[0] ? step : last), undefined)
}

function context(canvas: HTMLCanvasElement) {
  const g = canvas.getContext('2d', { alpha: false }) as CanvasRenderingContext2D
  g.imageSmoothingQuality = 'high'
  return g
}

export function mountScrollHome(
  root: HTMLElement,
  { crate: crateEntries, dir, recording }: { crate: Crate; dir: string; recording: Recording },
): () => void {
  const part = (name: string) => root.querySelector(`[data-part="${name}"]`) as HTMLElement
  const children = (el: HTMLElement) => [...el.children] as HTMLElement[]
  const off = new AbortController()
  const listen = { passive: true, signal: off.signal }
  const still = matchMedia(STILL)
  let moving = false
  let queued = false
  // A browser that cannot decode the captures gets the still page instead of an empty stage.
  let broken = false

  const ask = () => {
    if (queued || off.signal.aborted) return
    queued = true
    requestAnimationFrame(paint)
  }

  const frame = (name: string) => heroFrame(dir, recording, name)

  async function bitmap(file: string, priority?: RequestPriority) {
    const response = await fetch(file, { signal: off.signal, priority })
    if (!response.ok) throw new Error(`${file}: ${response.status}`)
    const image = await createImageBitmap(await response.blob())
    if (!off.signal.aborted) return image
    image.close()
    throw new Error(`${file}: the page has gone`)
  }

  const crateBox = part('box')
  const cards = children(crateBox)
  const values = [...part('tags').querySelectorAll<HTMLElement>('dd > span')]
  let shown = 0
  // The tags of the record in front leave, the record falls, and those of the next one come out of
  // its cover and go to their rows.
  function crate(p: number) {
    const last = crateEntries.length - 1
    const run = p * last
    const base = Math.min(Math.floor(run), last - 1)
    const t = run - base
    const small = isSmall()
    // Each cover stops flat and at its exact size before it falls.
    const q = base + smooth(seg(t, 0.16, 0.62))
    const n = t < 0.36 ? base : base + 1
    if (n !== shown) {
      shown = n
      values.forEach((el, i) => {
        el.textContent = crateEntries[n].tags[i]
      })
    }
    // Everything is measured before anything moves, so a frame lays the page out once.
    const area = crateBox.getBoundingClientRect()
    const size = cards[0].offsetWidth
    const left = area.left + (area.width - size) / 2
    const top = area.top + cards[0].offsetTop
    const rows = values.map((el) => {
      const row = (el.parentElement as HTMLElement).getBoundingClientRect()
      return { x: row.left, y: row.top, width: el.offsetWidth }
    })
    cards.forEach((el, i) => {
      const d = i - q
      el.style.transform =
        d >= 0
          ? `translate3d(0,${-d * (small ? size * 0.083 : 30)}px,${-d * 78}px) rotateX(${-Math.min(d, 1) * 7}deg)`
          : `translate3d(0,${-d * 40}px,${-d * 60}px) rotateX(${Math.max(d, -1) * 78}deg)`
      el.style.opacity = String(d < 0 ? 1 - seg(-d, 0.8, 1) : 1 - seg(d, 4.5, 6))
      el.style.visibility = d <= -1 ? 'hidden' : 'visible'
      const cover = el.querySelector('img')
      if (cover) cover.style.opacity = String(1 - seg(d, 0.3, 0.7))
    })
    values.forEach((el, i) => {
      if (n === base) {
        const gone = seg(t, 0.1 + i * 0.015, 0.24 + i * 0.015)
        el.style.opacity = String(1 - gone)
        el.style.transform = `translate3d(${-10 * gone}px,0,0)`
        return
      }
      const e = smooth(seg(t, 0.46 + i * 0.045, 0.74 + i * 0.045))
      const { x, y, width } = rows[i]
      // On a desktop they start over the cover's left edge, half out of it. On a phone the cover
      // is below the rows, so they rise from just above it.
      const dx = small ? 0 : left - width * 0.45 - x
      const dy = (small ? top - 34 : top + size * (0.18 + i * 0.13)) - y
      el.style.opacity = String(seg(e, 0, 0.25))
      el.style.transform = `translate3d(${dx * (1 - e)}px,${dy * (1 - e)}px,0) scale(${mix(0.7, 1, e)})`
    })
  }

  const cueArt: Record<string, ImageBitmap> = {}
  let cuesAsked = false
  function loadCues() {
    if (cuesAsked) return
    cuesAsked = true
    for (const name of CUE_ART)
      bitmap(
        name === 'onda' ? WAVE : `${dir}/cues/${name}.avif`,
        // Nothing can be drawn until the ground is there.
        name === 'base' ? 'high' : undefined,
      )
        .then((image) => {
          cueArt[name] = image
          ask()
        })
        // Without its ground nothing else can be drawn, so the finished capture stands in. Any
        // other missing step leaves the ground showing.
        .catch(() => {
          if (name === 'base') root.dataset.cues = 'still'
        })
  }
  const editor = part('editor')
  const views = [...editor.querySelectorAll('canvas')]
  let cueKey = ''
  function cues(p: number) {
    loadCues()
    const run = smooth(seg(p, 0.02, 0.36))
    const name = moving ? reached(STEPS, p)?.[1] : 'dos'
    const small = isSmall()
    const d = density()
    const loaded = Object.keys(cueArt).length
    const position = name ?? Math.round(run * RUN)
    const key = [editor.clientWidth, innerHeight, small, position, loaded].join()
    if (key === cueKey || !cueArt.base) return
    cueKey = key
    const full = name ? cueArt[name] : null
    const tick = Math.round(run * 8)
    const { color: playhead, backgroundColor: ground } = getComputedStyle(editor)
    for (const [i, canvas] of views.entries()) {
      if (small && i === 0) continue
      const W = Math.round(canvas.clientWidth * d)
      const H = Math.round(canvas.clientHeight * d)
      if (canvas.width !== W || canvas.height !== H) {
        canvas.width = W
        canvas.height = H
      }
      const g = context(canvas)
      // The overview would be unreadable on a phone: what stays is the wave around the playhead
      // and the pads, both enlarged.
      const s = small ? (i === 1 ? H / 1165 : W / 1130) : W / EDITOR_WIDTH
      const sx = small ? (i === 1 ? 2148 - W / s / 2 : 66) : 0
      const sy = (small ? PHONE_ZONE_TOP : ZONE_TOP)[i]
      const put = (image: ImageBitmap, x: number, y: number) =>
        g.drawImage(image, (x - sx) * s, (y - sy) * s, image.width * s, image.height * s)
      g.fillStyle = ground
      g.fillRect(0, 0, W, H)
      const whole = full ?? (run >= 1 && cueArt.drop)
      if (whole) {
        put(whole, 0, 0)
        continue
      }
      put(cueArt.base, 0, 0)
      const overview = tick && cueArt[`t${tick}`]
      if (overview) put(overview, 0, 6)
      if (i !== 1 || !cueArt.onda) continue
      g.save()
      g.beginPath()
      g.rect((96 - sx) * s, (WAVE_TOP - sy) * s, 4101 * s, WAVE_HEIGHT * s)
      g.clip()
      put(cueArt.onda, 96 - Math.round(run * RUN), WAVE_TOP)
      g.restore()
      g.fillStyle = playhead
      g.fillRect(
        Math.round((2147 - sx) * s),
        (642 - sy) * s,
        Math.max(1, Math.round(3 * s)),
        1068 * s,
      )
    }
  }

  const [fake, scan, wall, vFake, vReal] = ['fake', 'scan', 'wall', 'vFake', 'vReal'].map(part)
  function quality(p: number) {
    const s = seg(p, 0.1, 0.78)
    fake.style.clipPath = `inset(0 ${(1 - s) * 100}% 0 0)`
    scan.style.transform = `translateX(${innerWidth * s}px)`
    scan.style.opacity = s > 0 && s < 1 ? '1' : '0'
    wall.style.clipPath = `inset(-80px ${(1 - s) * 100}% -4px 0)`
    vFake.style.opacity = s > 0.3 ? '1' : '0'
    vReal.style.opacity = s < 0.72 ? '1' : '0'
  }

  const heroSection = part('hero')
  const stage = part('intro').parentElement as HTMLElement
  const film = part('film') as HTMLCanvasElement
  const art: Patch[][] = []
  let artAsked = false
  // The browser paints the pieces black until it has decoded their picture. One that cannot
  // decode it ahead of time still opens the window; one that cannot load it ends in the still page.
  let ready = false
  function awaitPicture() {
    const picture = new Image()
    picture.src = frame('0')
    const done = () => {
      if (off.signal.aborted) return
      ready = true
      root.dataset.app = 'ready'
      wake()
    }
    picture.decode().then(done, done)
  }
  function loadApp() {
    if (artAsked) return
    artAsked = true
    awaitPicture()
    Promise.all([
      bitmap(frame('0')),
      ...recording.steps.map((set) =>
        Promise.all(
          set.map(async ([file, ...box]): Promise<Patch> => [await bitmap(frame(file)), ...box]),
        ),
      ),
    ])
      .then(([base, ...rest]) => {
        art.push([[base as ImageBitmap, 0, 0, FW, FH]], ...(rest as Patch[][]))
        ask()
      })
      .catch(() => {
        broken = true
        if (!off.signal.aborted) setup()
      })
  }

  // On a phone the app fills the screen and the camera only goes from column to column. At the
  // end it shrinks at the pace the next section rises, so no gap opens between the two.
  const flatHeight = () => Math.round((innerWidth * FH) / FW)
  const phoneRoom = () => stage.offsetHeight - HEADER
  const leaving = () => 1 - (phoneRoom() - flatHeight()) / (heroSection.offsetHeight - innerHeight)
  function phoneShot(p: number): Shot {
    // Half a screen as a fraction of the window, so the edge never cuts a column.
    const half = innerWidth / ((2 * phoneRoom() * FW) / FH)
    const first = half + 0.006
    const last = 0.985 - half
    const stops = [
      [0.24, first],
      [0.36, first],
      [0.43, 0.45],
      [0.53, 0.45],
      [0.59, 0.65],
      [0.64, 0.65],
      [0.7, last],
      [1, last],
    ]
    let i = 0
    while (i < stops.length - 2 && p > stops[i + 1][0]) i++
    const [a, b] = [stops[i], stops[i + 1]]
    return {
      x: mix(a[1], b[1], smooth(seg(p, a[0], b[0]))),
      y: 0.5,
      near: 1 - seg(p, leaving(), 1),
    }
  }
  function shot(p: number): Shot {
    if (isPhone()) return phoneShot(p)
    let i = 0
    while (i < CAMERA.length - 2 && p > CAMERA[i + 1][0]) i++
    const [a, b] = [CAMERA[i], CAMERA[i + 1]]
    const k = smooth(seg(p, a[0], b[0]))
    return { x: mix(a[1], b[1], k), y: mix(a[2], b[2], k), near: mix(a[3], b[3], k) }
  }
  let painted = ''
  function drawApp(cam: Shot, p: number, w: number, h: number, tall: number) {
    if (!art.length) return
    const d = density()
    const small = isPhone()
    const W = Math.round(w * d)
    const H = Math.round(h * d)
    const T = Math.round(tall * d)
    // Up close one pixel of the capture is one pixel of the screen, up to a limit.
    const near = clamp(FW / W, 1.3, 1.8)
    const z = Math.max(small ? 1 : mix(1, near, cam.near), (H * FW) / (W * FH))
    const at = small ? 0.24 + (p - 0.24) * 1.18 : p
    let state = 0
    while (state < STATE_AT.length - 1 && at >= STATE_AT[state + 1]) state++
    const s = (W * z) / FW
    const ox = Math.round(clamp(cam.x * FW * s - W / 2, 0, FW * s - W))
    const oy = Math.round(clamp(cam.y * FH * s - H / 2, 0, Math.max(0, FH * s - H)))
    const key = [W, H, s, ox, oy, state].join()
    if (key === painted) return
    painted = key
    if (film.width !== W || film.height !== T) {
      film.width = W
      film.height = T
    }
    film.style.height = `${tall}px`
    const g = context(film)
    g.imageSmoothingEnabled = Math.abs(s - 1) > 0.001
    for (const patches of art.slice(0, state + 1))
      for (const [image, x, y, iw, ih] of patches) {
        const x0 = Math.round(x * s) - ox
        const y0 = Math.round(y * s) - oy
        const x1 = Math.round((x + iw) * s) - ox
        const y1 = Math.round((y + ih) * s) - oy
        if (x1 > 0 && y1 > 0 && x0 < W && y0 < H) g.drawImage(image, x0, y0, x1 - x0, y1 - y0)
      }
    film.style.opacity = '1'
  }

  const kit = part('kit')
  const scene = part('scene')
  const app = part('app')
  const intro = part('intro')
  const box = (className: string) => {
    const el = document.createElement('div')
    el.className = className
    return el
  }
  const floor = box('floor')
  const parts = [
    ...PIECES,
    ...FIELDS.map(([y, lift, width]) => [
      recording.fields,
      y,
      width ?? 1754 - recording.fields,
      43,
      lift,
    ]),
  ]
  const holes = parts.map(() => box('hole'))
  const pieces = parts.map(() => box('piece'))
  kit.replaceChildren(floor, ...holes, ...pieces)
  kit.style.setProperty('--window', `url(${frame('0')})`)
  floor.style.backgroundSize = '100% 100%'
  // Each piece is painted once at a larger size and scaled down, so moving never repaints it and
  // its tilted edges stay clean.
  const oversize = isPhone() ? 1 : 1.6
  let kitWidth = 0
  function layKit(w: number) {
    if (w === kitWidth) return
    kitWidth = w
    const k = w / 1800
    kit.style.width = `${w}px`
    kit.style.height = `${(w * FH) / FW}px`
    parts.forEach(([x, y, pw, ph], i) => {
      const place = (el: HTMLElement, m: number) => {
        el.style.left = `${x * k}px`
        el.style.top = `${y * k}px`
        el.style.width = `${pw * k * m}px`
        el.style.height = `${ph * k * m}px`
      }
      place(holes[i], 1)
      place(pieces[i], oversize)
      pieces[i].style.backgroundSize = `${w * oversize}px ${(w * oversize * FH) / FW}px`
      pieces[i].style.backgroundPosition = `${-x * k * oversize}px ${-y * k * oversize}px`
    })
  }

  // The window arrives whole and, once its picture is ready, opens by itself. From there the
  // scroll puts it back together.
  let opened = 0
  let tilt = { x: 0, y: 0 }
  let aim = { x: 0, y: 0 }
  function hero(p: number) {
    if (!moving) return
    // Once the headline has gone the lights go down and the app is alone.
    const out = smooth(seg(p, 0.02, 0.12))
    const small = isPhone()
    intro.style.opacity = String(1 - out)
    intro.style.visibility = out === 1 ? 'hidden' : ''
    intro.style.transform = `translate3d(0,${Math.round(-out * 70)}px,0)`
    const w = app.offsetWidth
    const cam = shot(p)
    const flat = Math.round((w * FH) / FW)
    const tall = small ? phoneRoom() : flat
    const h = Math.round(mix(flat, tall, cam.near))
    const left = Math.round((innerWidth - w) / 2)
    const top = small ? HEADER : Math.round(HEADER + (innerHeight - HEADER - h) / 2)
    app.style.height = `${h}px`
    app.style.transform = `translate3d(${left}px,${top}px,0)`
    const apart = 1 - seg(p, 0, JOIN)
    const joined = apart === 0
    scene.style.visibility = joined ? 'hidden' : 'visible'
    app.style.opacity = String(small ? 1 - seg(apart, 0, 0.03) : joined ? 1 : 0)
    if (joined || small) drawApp(cam, p, w, h, tall)
    if (joined) return
    const kw = small ? (tall * FW) / FH : w
    const kh = (kw * FH) / FW
    layKit(kw)
    // It lands exactly where the canvas paints it: centred on a desktop, by its first column on
    // a phone.
    const t = smooth(apart)
    const x = small ? -clamp(cam.x * kw - w / 2, 0, kw - w) : left
    const restX = (innerWidth - kw) / 2
    const restY = small ? HEADER + (innerHeight - HEADER - kh) / 2 : top
    const [px, py, size, ax, ay, az] = POSE[small ? 1 : 0]
    // The narrower or shorter the screen, the more room the text takes and the app steps aside.
    const shift = small
      ? 0
      : intro.offsetLeft - Math.max(Math.min(56, innerWidth * 0.04), innerWidth / 2 - 760)
    const dx =
      shift +
      innerWidth * (px + (!small && innerWidth < 1000 ? 0.22 : innerWidth < 1240 ? 0.16 : 0.03))
    const dy = innerHeight * py + (small ? Math.max(0, 844 - innerHeight) / 2 : 0)
    kit.style.transform = [
      `translate3d(${mix(x, restX + dx, t)}px,${mix(top, restY + dy, t)}px,0)`,
      `scale(${mix(1, (size * w) / kw, t)})`,
      `rotateX(${(ax + tilt.x) * t}deg) rotateY(${(ay + tilt.y) * t}deg) rotateZ(${az * t}deg)`,
    ].join(' ')
    const lift = kw / 1440
    parts.forEach(([x0, y0, , , z], i) => {
      // They settle from the bottom up: the highest is the last to land.
      const late = (1 - z / 330) * 0.3
      const wave = (x0 + y0) / 9000
      const e = smooth(seg(apart, late, late + 0.7)) * smooth(seg(opened, wave, wave + 0.68))
      pieces[i].style.transform = `translate3d(0,0,${z * lift * e + 0.4}px) scale(${1 / oversize})`
      pieces[i].style.setProperty('--rim', String(0.24 * Math.min(1, e * 3)))
      holes[i].style.opacity = String(Math.min(1, e * 6))
    })
  }

  let awake = false
  let openedAt = 0
  let previous = 0
  function breathe(now: number) {
    if (off.signal.aborted) return
    // The loop sleeps below the first screen, so nobody would finish opening it on the way back.
    if (ready && scrollY >= innerHeight) openedAt = -Infinity
    else if (ready) openedAt ||= now
    const k = ready ? clamp((now - openedAt - 250) / 1300) : 0
    opened = 1 - (1 - k) ** 3
    // Nothing to measure from on the first frame after waking, so it counts as one at 60 Hz.
    const pull = ease60(0.09, previous ? clamp(now - previous, 0, 64) : FRAME)
    previous = now
    tilt = { x: tilt.x + (aim.x - tilt.x) * pull, y: tilt.y + (aim.y - tilt.y) * pull }
    hero(progress(heroSection.getBoundingClientRect()))
    const settling = Math.abs(aim.x - tilt.x) + Math.abs(aim.y - tilt.y) > 0.01
    awake = moving && scrollY < innerHeight && ((ready && k < 1) || settling)
    if (awake) requestAnimationFrame(breathe)
  }
  const wake = () => {
    if (awake || !moving || off.signal.aborted) return
    awake = true
    previous = 0
    requestAnimationFrame(breathe)
  }

  // The window arrives lying down, as it left in the hero, and stands up whole.
  const last = part('last')
  const end = part('end')
  function closing() {
    const r = end.getBoundingClientRect()
    const t = moving
      ? smooth(seg((innerHeight - r.top) / Math.min(r.height, innerHeight * 0.8), 0.1, 1))
      : 1
    last.style.transform =
      t === 1 ? 'none' : `rotateX(${(1 - t) * 38}deg) scale(${mix(0.86, 1, t)})`
  }

  // One window lies down, the others come out from under it, and they stand up in a row with every
  // title in sight. All of them hold the same playlist, so its row rises while they part.
  const deck = part('win')
  const windows = children(deck).slice(0, PROGRAMS.length)
  const [slot, row] = ['slot', 'row'].map(part)
  function programs(p: number) {
    const w = deck.offsetWidth
    const small = isSmall()
    const land = smooth(seg(p, 0.6, 0.9))
    const tilt = smooth(seg(p, 0.03, 0.32)) * (1 - land)
    const gap = w * (small ? 0.24 : 0.2)
    // The height of the title bar in each capture, so what shows of a window is its title.
    const step = deck.offsetHeight * (small ? 0.17 : 0.11)
    const parted = (i: number) => (i ? smooth(seg(p, 0.06 + i * 0.06, 0.26 + i * 0.08)) : 0)
    const spread = (parted(1) + parted(2) + parted(3)) / 2
    deck.style.transform = [
      `translate3d(0,${step * 1.5 * land}px,0)`,
      `scale(${mix(1, small ? 0.8 : 0.84, tilt)})`,
      `rotateX(${56 * tilt}deg) rotateZ(${-38 * tilt}deg)`,
      `translate3d(0,0,${gap * spread * tilt}px)`,
    ].join(' ')
    windows.forEach((el, i) => {
      const down = gap * i * parted(i) * (1 - land) + i * 0.6
      el.style.transform = `translate3d(0,${-step * i * land}px,${-down}px) scale(${1 - 0.045 * i * land})`
      el.style.visibility = i && !parted(i) ? 'hidden' : 'visible'
    })
    const up = smooth(seg(p, 0.03, 0.2)) * (1 - smooth(seg(p, 0.56, 0.76)))
    row.style.transform = `translate3d(0,0,${0.5 + w * 0.13 * up}px) scale(${1 + 0.06 * up})`
    row.style.setProperty('--up', String(up))
    slot.style.opacity = up ? '1' : '0'
  }

  const progress = (r: DOMRect) => clamp(-r.top / (r.height - innerHeight))
  const cueSection = part('cues')
  // [section, how it draws, where it rests when nothing may move]
  const scenes: [HTMLElement, (p: number) => void, number][] = [
    [heroSection, hero, 0],
    [part('quality'), quality, 1],
    [part('crate'), crate, 0],
    [cueSection, cues, 1],
    [part('programs'), programs, 1],
    [part('close'), closing, 1],
  ]
  const DARK = ['quality', 'cues', 'close']
  const sections = [...root.querySelectorAll<HTMLElement>('main > section')]
  function paint() {
    queued = false
    if (off.signal.aborted) return
    const under = sections.find((el) => {
      const r = el.getBoundingClientRect()
      return r.top <= HEADER / 2 && r.bottom > HEADER / 2
    })
    const name = under?.dataset.part ?? ''
    const past = end.getBoundingClientRect().bottom <= HEADER / 2
    const lightsDown =
      name === 'hero' && moving && progress(heroSection.getBoundingClientRect()) > 0.1
    const room = past ? 'close' : DARK.includes(name) || lightsDown ? name : ''
    if (room) root.dataset.room = room
    else delete root.dataset.room
    // Asked for on arrival, two megabytes of captures come late and the editor enters empty.
    if (cueSection.getBoundingClientRect().top < innerHeight * 2.5) loadCues()
    for (const [el, draw, rest] of scenes) {
      const r = el.getBoundingClientRect()
      if (r.bottom > -80 && r.top < innerHeight + 80) draw(moving ? progress(r) : rest)
    }
  }

  const overlap = () => {
    part('quality').style.marginTop =
      moving && isPhone() ? `${-(phoneRoom() - flatHeight())}px` : ''
  }
  function setup() {
    moving = !still.matches && !broken
    root.toggleAttribute('data-motion', moving)
    if (moving) {
      loadApp()
      wake()
    } else {
      for (const el of [intro, app, film]) el.removeAttribute('style')
      painted = ''
    }
    cueKey = ''
    overlap()
    ask()
  }

  still.addEventListener('change', setup, { signal: off.signal })
  addEventListener('scroll', ask, listen)
  addEventListener(
    'resize',
    () => {
      overlap()
      ask()
    },
    listen,
  )
  if (matchMedia('(hover: hover)').matches)
    addEventListener(
      'pointermove',
      (e) => {
        if (scrollY > innerHeight * 0.6) return
        aim = { x: -(e.clientY / innerHeight - 0.5) * 7, y: (e.clientX / innerWidth - 0.5) * 9 }
        wake()
      },
      listen,
    )
  setup()

  return () => {
    off.abort()
    for (const image of [...Object.values(cueArt), ...art.flat().map(([bitmap]) => bitmap)])
      image.close()
  }
}
