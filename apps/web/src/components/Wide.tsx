import type { ReactNode } from 'react'

// The measure and type every page wearing .wide shares.
export const WRAP = 'mx-auto w-full max-w-[1320px] px-[clamp(20px,4vw,56px)]'
export const H1 =
  'text-[clamp(2.35rem,5.4vw,5rem)] leading-none font-semibold tracking-[-0.045em] text-balance'
export const H2 =
  'text-[clamp(1.75rem,2.9vw,2.6rem)] leading-[1.06] font-semibold tracking-[-0.032em] text-balance'
export const H2_ROOM =
  'max-w-[16em] text-[clamp(2rem,4.4vw,4.1rem)] leading-[1.02] font-semibold tracking-[-0.038em] text-balance'
export const H3 = 'text-lg leading-snug font-semibold tracking-[-0.015em]'
export const LEDE =
  'max-w-[34em] text-[clamp(1.08rem,1.4vw,1.25rem)] leading-normal text-pretty text-muted'
// Beside a title in a list: what it says, in the row's own column.
export const ROW = 'text-[1.12rem] leading-snug font-semibold tracking-[-0.015em]'
export const TEXT = 'text-[17px] leading-relaxed text-pretty text-muted'

export function Section({
  room,
  first,
  children,
}: {
  room?: boolean
  first?: boolean
  children: ReactNode
}) {
  return (
    <section
      className={`${room ? 'room' : ''} ${first ? '' : 'pt-[clamp(56px,9vh,104px)]'} pb-[clamp(56px,9vh,104px)]`}
    >
      <div className={`${WRAP} grid gap-[clamp(24px,4vh,40px)]`}>{children}</div>
    </section>
  )
}
