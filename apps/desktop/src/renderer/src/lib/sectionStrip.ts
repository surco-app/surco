const STRIP = '[data-testid="section-strip"]'
const SCROLLER = '[data-testid="editor-scroll"]'

function placeOf(
  el: Element,
): { strip: HTMLElement; section: HTMLElement; scroller: HTMLElement } | null {
  const strip = el.closest<HTMLElement>(STRIP)
  const section = strip?.parentElement
  const scroller = strip?.closest<HTMLElement>(SCROLLER)
  return strip && section && scroller ? { strip, section, scroller } : null
}

export function sectionOf(header: Element): HTMLElement | null {
  return placeOf(header)?.section ?? null
}

// The browser brings a focused control, a scrollIntoView or the caret of a field to the edge
// of the scroller, which is under the stuck strip. With the focus in a section its own strip
// decides: the tallest one, over a field in a section with a short strip, scrolled the view at
// the first letter typed. With the focus elsewhere the tallest covers wherever it goes next.
export function keepRoomForStrips(scroller: HTMLElement): void {
  const strips = [...scroller.querySelectorAll<HTMLElement>(STRIP)]
  const own = strips.find((el) => el.parentElement?.contains(document.activeElement))
  const heights = (own ? [own] : strips).map((el) => el.offsetHeight)
  scroller.style.scrollPaddingTop = `${Math.max(0, ...heights)}px`
}

export function watchStrip(strip: HTMLElement): (() => void) | undefined {
  const scroller = strip.closest<HTMLElement>(SCROLLER)
  if (!scroller) return
  keepRoomForStrips(scroller)
  if (typeof ResizeObserver === 'undefined') return
  const ro = new ResizeObserver(() => keepRoomForStrips(scroller))
  ro.observe(strip)
  return () => ro.disconnect()
}

// Folded from its stuck strip, a section shrinks to a strip above the view. Its start is
// brought to where the strip stands first, so the strip does not move under the pointer.
export function holdStripOnFold(header: Element): void {
  const place = placeOf(header)
  if (!place) return
  const slid = place.strip.getBoundingClientRect().top - place.section.getBoundingClientRect().top
  if (slid > 1) place.scroller.scrollTop -= slid
}

function goToStart({ scroller, section }: { scroller: HTMLElement; section: HTMLElement }): void {
  scroller.scrollTop += section.getBoundingClientRect().top - scroller.getBoundingClientRect().top
}

function shows({ strip, scroller }: { strip: HTMLElement; scroller: HTMLElement }): boolean {
  const view = scroller.getBoundingClientRect()
  const at = strip.getBoundingClientRect()
  return at.top >= view.top - 1 && at.bottom <= view.bottom + 1
}

// The stuck strip of the section being read is the first that shows; the ones before it are out.
export function headerInView(): HTMLElement | undefined {
  return [...document.querySelectorAll<HTMLElement>(`${SCROLLER} [data-section-header]`)].find(
    (header) => {
      const place = placeOf(header)
      return place !== null && shows(place)
    },
  )
}

// The strip of a section scrolled past waits at the section's foot, so the browser's own scroll
// to a control in it shows the end of the section. This goes to its start.
export function focusInStrip(control: HTMLElement): void {
  const place = placeOf(control)
  if (!place) {
    control.focus()
    return
  }
  control.focus({ preventScroll: true })
  const view = place.scroller.getBoundingClientRect()
  const start = place.section.getBoundingClientRect().top
  const end = start + place.strip.getBoundingClientRect().height
  if (start < view.top - 1 || end > view.bottom + 1) goToStart(place)
}

// Hands the focus back to a control the DJ left, which is no jump: the view stays halfway down
// the section, where they were reading, as long as the strip that holds the control shows.
export function returnFocusToStrip(control: HTMLElement): void {
  control.focus({ preventScroll: true })
  const place = placeOf(control)
  if (place && !shows(place)) goToStart(place)
}
