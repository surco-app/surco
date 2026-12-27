import {
  type CueRule,
  type FlowRepeat,
  formatRepeatWhen,
  type RepeatWhen,
  ROOM_GAP,
  repeatWhenOf,
  slotCount,
} from './cueFlows'

type Translate = (key: string, params?: Record<string, unknown>) => string

const list = (language: string, items: string[], type: 'conjunction' | 'disjunction'): string =>
  new Intl.ListFormat(language, { type }).format(items)

export function repeatConditions(when: RepeatWhen, t: Translate, language: string): string {
  return list(
    language,
    [
      ...(when.fits ? [t('settings.cueFlows.whenEach.fits')] : []),
      ...(['before', 'after'] as const).flatMap((side) =>
        when[side] === null
          ? []
          : [t(`settings.cueFlows.whenEach.${side}`, { count: when[side], bars: when[side] })],
      ),
      ...(when.sections.length === 0
        ? []
        : [
            t('settings.cueFlows.whenEach.in', {
              sections: list(
                language,
                when.sections.map((s) => t(`settings.cueFlows.inSection.${s}`)),
                'disjunction',
              ),
            }),
          ]),
    ],
    'conjunction',
  )
}

const barsLabel = (bars: number, t: Translate): string =>
  bars === 0 ? t('settings.cueFlows.barsZero') : t('settings.cueFlows.bars', { count: bars })

const repeatLabel = (repeat: FlowRepeat, t: Translate): string =>
  repeat === 'edge'
    ? t('settings.cueFlows.repeatEdge')
    : t('settings.cueFlows.repeat', { count: repeat })

// The colours themselves are left out: the web draws them on the wave. What a square says is
// kept, in the row's order: its distance, and the conditions its repetition has of its own.
function colorWords(rule: CueRule, t: Translate, language: string): string {
  const slots = Array.from({ length: slotCount(rule) }, (_, i) => i)
  const shown = rule.direction === 'back' ? [...slots].reverse() : slots
  const each = !('fixed' in rule.color)
  return shown
    .map((slot) => {
      const when = repeatWhenOf(rule, slot + 1)
      const distance = each ? ` ${rule.bars * (slot + 1)}` : ''
      const own =
        formatRepeatWhen(when) === 'rule'
          ? ''
          : `${t('settings.cueFlows.whenEachLead')}${t('settings.cueFlows.whenEach.lineAll', { conditions: repeatConditions(when, t, language) })}`
      return distance + own
    })
    .join('')
}

export function cueRuleSentence(rule: CueRule, t: Translate, language: string): string {
  const moves = rule.bars > 0
  const when =
    rule.when === 'room'
      ? `${t('settings.cueFlows.sentence.roomLead')} ${t('settings.cueFlows.sentence.roomBars', { count: rule.gap ?? ROOM_GAP })}${t('settings.cueFlows.sentence.roomAfter')}`
      : t(`settings.cueFlows.when.${rule.when}`)
  const sentence = [
    t(`settings.cueFlows.from.${rule.from}`),
    ...(moves ? [t(`settings.cueFlows.direction.${rule.direction}`)] : []),
    `${moves ? `${t('settings.cueFlows.sentence.every')} ` : ''}${barsLabel(rule.bars, t)}`,
    ...(moves ? [repeatLabel(rule.repeat, t)] : []),
    when,
    `${t('settings.cueFlows.sentence.put')} ${t(`settings.cueFlows.place.${rule.place}`)}${
      rule.place === 'call'
        ? ''
        : ` ${t(`settings.cueFlows.colorMode.${'fixed' in rule.color ? 'fixed' : 'each'}`)}${colorWords(rule, t, language)}`
    }`,
  ].join(', ')
  return sentence.replace(/\s+/g, ' ').trim()
}
