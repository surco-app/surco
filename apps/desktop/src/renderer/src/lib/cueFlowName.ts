import type { TFunction } from 'i18next'
import { BUNDLED_FLOWS, type CueFlow, sameFlowRules } from '../../../shared/cueFlows'

export function flowName(flow: CueFlow, t: TFunction): string {
  return flow.name || t(`cueFlows.builtIn.${flow.id}`, { defaultValue: t('cueFlows.unnamed') })
}

// The line promises the marks of the flow as Surco ships it, so a renamed one keeps it and one
// whose rules the DJ changed loses it.
export function flowDescription(flow: CueFlow, t: TFunction): string {
  const shipped = BUNDLED_FLOWS.find((b) => b.id === flow.id)
  return shipped && sameFlowRules(shipped, flow) ? t(`cueFlows.description.${flow.id}`) : ''
}
