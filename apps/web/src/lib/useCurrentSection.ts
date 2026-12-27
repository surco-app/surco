import { useEffect, useRef, useState } from 'react'

// Which of a page's sections the reader is on: the last one to cross a line a third of the way
// down the window. The index that shows it scrolls by itself to keep that entry in sight.
export function useCurrentSection(ids: readonly string[]) {
  const [current, setCurrent] = useState<string | null>(null)
  const navRef = useRef<HTMLDivElement>(null)
  // Callers build the list as they render, so its contents and not its identity re-run this.
  const key = ids.join(' ')

  useEffect(() => {
    const io = new IntersectionObserver(
      (entries) => {
        const crossing = entries.find((e) => e.isIntersecting)
        if (crossing) setCurrent(crossing.target.id)
      },
      { rootMargin: '-35% 0px -65% 0px' },
    )
    for (const id of key.split(' ')) {
      const el = document.getElementById(id)
      if (el) io.observe(el)
    }
    return () => io.disconnect()
  }, [key])

  useEffect(() => {
    const nav = navRef.current
    const link = current && nav?.querySelector<HTMLElement>(`a[href="#${current}"]`)
    if (!nav || !link) return
    // Never scrollIntoView: it would move the page the reader is scrolling.
    nav.scrollTo?.({
      left: link.offsetLeft - (nav.clientWidth - link.offsetWidth) / 2,
      top: link.offsetTop - (nav.clientHeight - link.offsetHeight) / 2,
    })
  }, [current])

  return { current, navRef }
}
