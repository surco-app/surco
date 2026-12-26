import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { Language } from '../i18n'
import { SCROLL_HOME } from '../lib/scrollHomeCopy'
import Picture, { DIR, spectrum } from './Picture'
import { H2, TEXT } from './Wide'

export default function Spectra({ title, lede }: { title: string; lede: string }) {
  const { i18n } = useTranslation()
  const copy = SCROLL_HOME[i18n.language as Language].quality
  const pair = useRef<HTMLDivElement>(null)
  const [drawn, setDrawn] = useState(false)

  useEffect(() => {
    const el = pair.current
    if (!el) return
    let gone = false
    const io = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting) return
        io.disconnect()
        // Uncovered before they load, the pictures would pop in after their own animation. One
        // that fails must not take the verdicts with it.
        const pictures = [...el.querySelectorAll<HTMLImageElement>('picture > img')]
        Promise.allSettled(pictures.map((picture) => picture.decode())).then(() => {
          if (!gone) setDrawn(true)
        })
      },
      // By its top edge and not by a share of it: zoomed in, the pair is taller than the screen.
      { threshold: 0, rootMargin: '0px 0px -35% 0px' },
    )
    io.observe(el)
    return () => {
      gone = true
      io.disconnect()
    }
  }, [])

  const tracks = [
    {
      name: 'fake',
      alt: copy.fakeAlt,
      cover: 'masterboy',
      track: 'Feel The Heat Of The Night',
      verdict: copy.fake,
      made: copy.made,
    },
    {
      name: 'real',
      alt: copy.realAlt,
      cover: 'sonoro',
      track: 'Get Up & Dance (Long Version)',
      verdict: copy.real,
    },
  ]
  return (
    <>
      <div
        ref={pair}
        data-testid="spectra"
        data-drawn={drawn ? '' : undefined}
        className="spectra grid grid-cols-2 gap-[clamp(10px,2vw,28px)]"
      >
        {tracks.map(({ name, alt, cover, track, verdict, made }) => (
          <figure key={name}>
            <div className="relative h-[clamp(260px,58vh,620px)] overflow-hidden mix-blend-lighten">
              <Picture
                name={`spectrum/${name}`}
                srcSet={spectrum(name)}
                alt={alt}
                width={5120}
                height={1440}
                className="[&>img]:size-full"
              />
              {made && (
                <p className="cut absolute inset-x-0 top-[22.9%] border-t-2 border-red">
                  <b className="absolute bottom-2 text-[clamp(1.1rem,2.2vw,2rem)] leading-none font-semibold tracking-[-0.02em] text-red">
                    {copy.wall}
                  </b>
                </p>
              )}
            </div>
            <figcaption className="mt-4 flex gap-3.5 leading-snug max-sm:flex-col">
              <img
                src={`${DIR}/covers/${cover}.webp`}
                alt=""
                width={48}
                height={48}
                loading="lazy"
                className="size-12 flex-none rounded-md object-cover"
              />
              <span>
                <b className="block font-medium">{track}</b>
                <span className="verdict block">
                  <span className={made ? 'text-red' : 'text-green'}>{verdict}</span>
                  {made && <small className="block text-sm text-muted">{made}</small>}
                </span>
              </span>
            </figcaption>
          </figure>
        ))}
      </div>
      <div className="grid gap-x-16 gap-y-3.5 lg:grid-cols-[1fr_1.4fr]">
        <h2 className={H2}>{title}</h2>
        <p className={TEXT}>{lede}</p>
      </div>
    </>
  )
}
