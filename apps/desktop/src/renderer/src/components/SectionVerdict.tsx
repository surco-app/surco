import type React from 'react'
import { SectionPill } from './SectionPill'

// What a folded section found and then what converting will do about it. With something found
// and no plan after it, nothing will be done: an "Off" beside it would say it twice.
export function SectionVerdict({
  found,
  foundTestid,
  plan,
  planDetail,
  planTestid,
}: {
  found?: string
  foundTestid: string
  plan?: string
  planDetail?: string
  planTestid: string
}): React.JSX.Element {
  return (
    <>
      {found && (
        <SectionPill tone="neutral" testid={foundTestid} numeric>
          {found}
        </SectionPill>
      )}
      {plan && (
        <SectionPill tone="accent" testid={planTestid} numeric detail={planDetail}>
          {plan}
        </SectionPill>
      )}
    </>
  )
}
