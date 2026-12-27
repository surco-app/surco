import type React from 'react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useChipOverflow } from '../hooks/useChipOverflow'
import { Tooltip } from './Tooltip'

interface SuggestionChipsProps {
  suggestions: string[]
  isOn: (s: string) => boolean
  isPartial?: (s: string) => boolean
  partialOf?: { count: (s: string) => number; total: number }
  onPick: (s: string) => void
  scope?: string
  dim?: boolean
  audioDerived?: boolean
  // Names the row so it remembers, across tracks and launches, whether it was left open.
  foldKey?: string
  // The list landed after the track was on screen, so it takes the one line kept for it.
  late?: boolean
  // What tells an arrival from a tag added by hand, when both change the list. The list itself
  // when absent.
  arrival?: string
}

// The line of chips before there is any, built as a chip is so it takes the same height: the
// list that lands later fills it instead of pushing what is under it.
export function ChipSlot({
  testId,
  loading,
}: {
  testId: string
  loading?: boolean
}): React.JSX.Element {
  return (
    <span aria-hidden="true" className="mt-1.5 flex">
      <span
        data-testid={testId}
        className={`w-11 rounded-full border px-2 py-0.5 text-label ${
          loading
            ? 'skeleton-sweep border-[var(--color-line-strong)] bg-[var(--color-panel-2)]'
            : 'invisible'
        }`}
      >
        &nbsp;
      </span>
    </span>
  )
}

// Suggestion chips collapse to the first few + a "+N" chip so a long list (a genre with
// ten Discogs styles) doesn't push the form down; clicking "+N" reveals the rest.
const OPEN_KEY = 'surco.chips.open.'

function leftOpen(foldKey: string | undefined): boolean {
  if (!foldKey) return false
  try {
    return window.localStorage.getItem(OPEN_KEY + foldKey) === '1'
  } catch {
    return false
  }
}

function rememberOpen(foldKey: string | undefined, open: boolean): void {
  if (!foldKey) return
  try {
    if (open) window.localStorage.setItem(OPEN_KEY + foldKey, '1')
    else window.localStorage.removeItem(OPEN_KEY + foldKey)
  } catch {
    return
  }
}

export function SuggestionChips({
  suggestions,
  isOn,
  isPartial,
  partialOf,
  onPick,
  scope,
  dim,
  audioDerived,
  foldKey,
  late,
  arrival,
}: SuggestionChipsProps): React.JSX.Element {
  const { t: tr } = useTranslation()
  const [chipsExpanded, setChipsExpanded] = useState(() => leftOpen(foldKey))
  const [openedHere, setOpenedHere] = useState(false)
  const setOpen = (open: boolean): void => {
    setChipsExpanded(open)
    setOpenedHere(open)
    if (!open) heldCount.current = 0
    rememberOpen(foldKey, open)
  }
  const moreRef = useRef<HTMLButtonElement>(null)
  const [cut, setCut] = useState<string | null>(null)
  const measureCut = (chip: HTMLElement, s: string): void => {
    const name = chip.querySelector<HTMLElement>('[data-chip-name]')
    setCut(name && name.scrollWidth > name.clientWidth ? s : null)
  }
  const foldedByHand = useRef(false)
  const firstRevealedRef = useRef<HTMLButtonElement>(null)
  const revealFromRef = useRef<number | null>(null)
  const stateOf = (s: string) => (isOn(s) ? 'on' : isPartial?.(s) ? 'some' : 'off')
  // Applied tags lead the row so "+N" never stands for one. The order only changes when
  // an applied tag would otherwise be hidden, never on a toggle of a chip in view: a chip
  // that moved when pressed would slide out from under the pointer.
  const listKey = suggestions.join('\n')
  const appliedFirst = (): string[] => [
    ...suggestions.filter((s) => stateOf(s) !== 'off'),
    ...suggestions.filter((s) => stateOf(s) === 'off'),
  ]
  const [lead, setLead] = useState(() => ({ key: listKey, chips: appliedFirst() }))
  // Suggestions that land with the track already on screen never push the form down: the row
  // keeps the chips it was showing, or its one line, and the rest wait behind "+N" even when
  // the row was left open on another track. The value above already names every applied tag.
  const arrivalKey = arrival ?? listKey
  const [firstKey] = useState(arrivalKey)
  const heldCount = useRef(0)
  const heldHeight = useRef(0)
  const [cededIn, setCededIn] = useState<string | null>(null)
  const atFirst = !late && arrivalKey === firstKey
  if (lead.key !== listKey) {
    const kept =
      heldCount.current > 0 && !partialOf ? lead.chips.filter((s) => suggestions.includes(s)) : []
    setLead({
      key: listKey,
      chips: [...kept, ...appliedFirst().filter((s) => !kept.includes(s))],
    })
  }
  const chips = lead.chips
  const expanded = chipsExpanded && (atFirst || openedHere)
  // Measured open or folded: an open row still has to know how many chips one line holds,
  // to offer the fold only where there is something to fold.
  const { containerRef, measureRef, visibleCount } = useChipOverflow(chips, chips.length > 0)
  // Over a selection there is no value above to name what was applied, so its chips always do.
  const appliedShown = atFirst || !!partialOf
  const appliedHidden =
    appliedShown && !expanded && chips.slice(visibleCount).some((s) => stateOf(s) === 'on')
  if (appliedHidden && lead.key === listKey) {
    const next = appliedFirst()
    if (next.join('\n') !== chips.join('\n')) setLead({ key: listKey, chips: next })
  }
  // With more applied tags than one line holds, the row grows to hold them all, and only
  // them: the rest stay behind "+N", so the form is pushed down by what the track carries
  // and not by every suggestion there is.
  const lastApplied = chips.reduce((last, s, i) => (stateOf(s) === 'on' ? i : last), -1)
  const foldedCount = Math.min(
    chips.length,
    Math.max(
      visibleCount,
      appliedShown ? lastApplied + 1 : 0,
      atFirst ? 0 : heldCount.current - (cededIn === listKey ? 1 : 0),
    ),
  )
  const foldable = chips.length > foldedCount
  const shownCount = expanded ? chips.length : foldedCount
  const showAll = expanded || shownCount > visibleCount
  useEffect(() => {
    if (atFirst) heldCount.current = shownCount > visibleCount ? shownCount : 0
  })
  // The "+N" that comes with the late ones needs room of its own: where the last line has none
  // it takes the place of one chip instead of opening another line. One chip, once a list: that
  // is all it needs, and giving up more until the row fits could render without end.
  useLayoutEffect(() => {
    const height = containerRef.current?.offsetHeight ?? 0
    if (atFirst) heldHeight.current = height
    else if (!expanded && heldCount.current > visibleCount && height > heldHeight.current)
      setCededIn(listKey)
  })
  // Pressing "+N" unmounts it, so focus would fall to the body. Land it on the first chip
  // the expansion revealed, which is where the keyboard user was heading anyway.
  useEffect(() => {
    if (!expanded) {
      if (foldedByHand.current) moreRef.current?.focus()
      foldedByHand.current = false
      return
    }
    if (revealFromRef.current === null) return
    revealFromRef.current = null
    firstRevealedRef.current?.focus()
  }, [expanded])
  const content = (s: string): React.ReactNode => (
    <span data-chip-name dir="auto" className="min-w-0 truncate">
      {s}
    </span>
  )
  const shareOf = (s: string): string | undefined =>
    partialOf && stateOf(s) === 'some'
      ? tr('fields.suggestionShare', {
          value: s,
          count: partialOf.count(s),
          total: partialOf.total,
        })
      : undefined
  const fillOf = (s: string): React.CSSProperties | undefined => {
    if (!partialOf || stateOf(s) !== 'some') return undefined
    const at = `${(partialOf.count(s) / partialOf.total) * 100}%`
    return {
      backgroundImage: `linear-gradient(to right, var(--color-accent-soft) ${at}, transparent ${at})`,
    }
  }
  return (
    <span
      ref={containerRef}
      data-testid={scope ? `field-suggestions-${scope}` : 'field-suggestions'}
      data-expanded={showAll ? 'true' : 'false'}
      // Colapsada, la fila es UNA línea pase lo que pase: nowrap + overflow-clip, y el
      // corte medido (useChipOverflow) decide cuántos chips entran dejando hueco al "+N" —
      // el corte fijo de antes saltaba a una segunda línea en columnas estrechas y
      // desperdiciaba hueco en las anchas. Expandida vuelve al wrap multilínea. El margen de
      // recorte deja pintar el anillo de foco de los chips sin mover ni un píxel de la fila.
      className={`relative flex items-center gap-1.5 ${dim ? 'mt-1' : 'mt-1.5'} ${
        showAll ? 'flex-wrap' : 'flex-nowrap overflow-clip [overflow-clip-margin:4px]'
      }`}
    >
      {chips.slice(0, shownCount).map((s, i) => {
        const state = stateOf(s)
        return (
          <button
            key={s}
            ref={i === revealFromRef.current ? firstRevealedRef : undefined}
            type="button"
            data-testid={scope ? `chip-${scope}-${s}` : `chip-${s}`}
            data-state={state}
            aria-pressed={state === 'on' ? true : state === 'some' ? 'mixed' : false}
            aria-label={audioDerived ? tr('fields.suggestionDetected', { value: s }) : shareOf(s)}
            style={fillOf(s)}
            onClick={() => onPick(s)}
            onPointerEnter={(e) => measureCut(e.currentTarget, s)}
            onFocus={(e) => measureCut(e.currentTarget, s)}
            // Colapsado, el chip puede encoger y truncar con elipsis — solo pasa en el caso
            // mínimo-1 (ni un chip cabe entero); si el corte dice que cabe, no encoge nada.
            // El anillo de foco va por fuera y separado 2 px, como en macOS: pegado al borde se
            // fundía con él, y por dentro un chip apagado con foco se leía como «some», que es
            // justo un borde de acento.
            className={`press inline-flex max-w-full items-center rounded-full border px-2 py-0.5 text-label transition-colors focus-visible:shadow-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent)] ${
              showAll ? 'shrink-0' : 'min-w-0'
            } ${
              state === 'on'
                ? 'border-[var(--color-accent)] bg-[var(--color-accent-soft)] text-fg'
                : state === 'some'
                  ? 'border-[var(--color-accent)] text-fg'
                  : dim
                    ? 'border-[var(--color-line)] text-fg-faint hover:bg-[var(--color-hover)]'
                    : audioDerived
                      ? 'border-dashed border-[var(--color-line-strong)] text-fg-faint hover:bg-[var(--color-hover)]'
                      : 'border-[var(--color-line-strong)] text-fg-muted hover:bg-[var(--color-hover)]'
            }`}
          >
            {audioDerived ? (
              <Tooltip label={tr('fields.suggestionDetected', { value: s })} />
            ) : (
              <Tooltip label={shareOf(s) ?? (cut === s ? s : '')} hoverOnly />
            )}
            {content(s)}
          </button>
        )
      })}
      {!expanded && chips.length > shownCount && (
        <button
          type="button"
          data-testid="chip-more"
          ref={moreRef}
          aria-expanded={false}
          onClick={() => {
            revealFromRef.current = shownCount
            setOpen(true)
          }}
          aria-label={tr('fields.suggestionsMore', {
            count: chips.length - shownCount,
          })}
          className="press shrink-0 rounded-full border border-[color-mix(in_srgb,var(--color-accent)_40%,transparent)] px-2 py-0.5 text-label text-[var(--color-accent)] transition-colors hover:bg-[var(--color-hover)] focus-visible:shadow-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent)]"
        >
          +{chips.length - shownCount}
        </button>
      )}
      {expanded && foldable && (
        <button
          type="button"
          data-testid="chip-less"
          aria-expanded={true}
          onClick={() => {
            foldedByHand.current = true
            setOpen(false)
          }}
          aria-label={tr('fields.suggestionsLess')}
          className="press shrink-0 rounded-full border border-[color-mix(in_srgb,var(--color-accent)_40%,transparent)] px-2 py-0.5 text-label text-[var(--color-accent)] transition-colors hover:bg-[var(--color-hover)] focus-visible:shadow-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent)]"
        >
          −
        </button>
      )}
      {
        // Fila gemela de medición: todos los chips más la sonda "+N" (con el mayor resto
        // posible, el caso más ancho), invisible y fuera del flujo. Debe replicar las clases
        // de tamaño de los chips reales (borde, padding, fuente) o las medidas mienten.
        // Solo la fila lleva testid: duplicar el de cada chip chocaría con los chip-* reales.
        <span className="pointer-events-none absolute inset-0 overflow-hidden">
          <span
            ref={measureRef}
            data-testid="field-suggestions-measure"
            aria-hidden="true"
            className="invisible absolute top-0 left-0 flex items-center gap-1.5 whitespace-nowrap"
          >
            {chips.map((s) => (
              <span key={s} className="rounded-full border px-2 py-0.5 text-label">
                {content(s)}
              </span>
            ))}
            <span className="rounded-full border px-2 py-0.5 text-label">+{chips.length - 1}</span>
          </span>
        </span>
      }
    </span>
  )
}
