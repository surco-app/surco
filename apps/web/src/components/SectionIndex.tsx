import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useCurrentSection } from '../lib/useCurrentSection'
import { WRAP } from './Wide'

// The parts of a long page, under the header while it is read. On a phone it slides sideways.
export default function SectionIndex({
  sections,
}: {
  sections: readonly { id: string; label: string }[]
}) {
  const { t } = useTranslation()
  const { current, navRef } = useCurrentSection(sections.map(({ id }) => id))
  return (
    <nav
      data-testid="section-index"
      aria-label={t('wayAround.onPage')}
      className="sticky top-16 z-20 border-b border-line bg-bg"
    >
      <div
        ref={navRef}
        className={`${WRAP} relative flex gap-1 overflow-x-auto [scrollbar-width:none]`}
      >
        {sections.map(({ id, label }) => (
          <a
            key={id}
            href={`#${id}`}
            data-testid="section-index-link"
            aria-current={current === id ? 'true' : undefined}
            className="flex-none border-b-2 border-transparent px-3.5 pt-3.5 pb-3 text-[15px] font-medium text-muted transition-colors first:-ml-3.5 hover:text-fg active:border-blue aria-[current]:border-fg aria-[current]:text-fg"
          >
            {label}
          </a>
        ))}
      </div>
    </nav>
  )
}

// Stops short of the header and the index, which would cover its title. A part that brings no room
// of its own above the title, `close`, stops a little earlier or the two would touch.
export function Anchored({
  id,
  testid,
  close,
  children,
}: {
  id?: string
  testid?: string
  close?: boolean
  children: ReactNode
}) {
  return (
    <div id={id} data-testid={testid} className={close ? 'scroll-mt-[144px]' : 'scroll-mt-[112px]'}>
      {children}
    </div>
  )
}
