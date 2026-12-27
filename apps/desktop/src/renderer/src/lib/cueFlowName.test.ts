import { describe, expect, it } from 'vitest'
import { BUNDLED_FLOWS, MIX_IN, MY_FLOW, ONE_AT_32 } from '../../../shared/cueFlows'
import i18n from '../i18n'
import ca from '../i18n/locales/ca.json'
import de from '../i18n/locales/de.json'
import en from '../i18n/locales/en.json'
import es from '../i18n/locales/es.json'
import fr from '../i18n/locales/fr.json'
import itIT from '../i18n/locales/it.json'
import ja from '../i18n/locales/ja.json'
import ptBR from '../i18n/locales/pt-BR.json'
import { flowDescription, flowName } from './cueFlowName'

const tr = i18n.getFixedT('en')

describe('flowName', () => {
  it('shows the name the user gave a flow, even a bundled one they renamed', () => {
    expect(flowName({ ...ONE_AT_32, name: 'Festival' }, tr)).toBe('Festival')
  })

  it('translates a bundled flow that was never renamed, since it is stored without a name', () => {
    expect(flowName(ONE_AT_32, tr)).toBe('One cue at 32')
  })

  it('calls a flow of the user without a name unnamed instead of showing an empty option', () => {
    expect(flowName({ id: 'x', name: '', markPoint: true, rules: [] }, tr)).toBe('Unnamed flow')
  })
})

const LOCALES = { ca, de, en, es, fr, it: itIT, ja, 'pt-BR': ptBR }
const builtIn = (locale: { cueFlows: { builtIn: object } }, id: string): unknown =>
  (locale.cueFlows.builtIn as Record<string, unknown>)[id]

describe('the names of the shipped flows', () => {
  it('names each one as the picker was drawn, so the Spanish DJ reads the words that were approved', () => {
    expect(BUNDLED_FLOWS.map((f) => builtIn(es, f.id))).toEqual([
      'Solo drops',
      'Frases de rekordbox',
      'Mix in 32',
      'Mix in 64',
      'Después del drop',
      'Entrada y drop',
      'Entrada y salida',
      'Mix in 64 ×3',
    ])
  })

  it('never leaves a shipped flow unnamed in any language', () => {
    for (const [lang, locale] of Object.entries(LOCALES))
      for (const f of BUNDLED_FLOWS)
        expect(builtIn(locale, f.id), `${lang} ${f.id}`).toEqual(expect.stringMatching(/\S/))
  })
})

describe('flowDescription', () => {
  it('says in one line what each shipped flow places, in the words of the approved picker', async () => {
    await i18n.changeLanguage('es')
    const es = i18n.getFixedT('es')
    await i18n.changeLanguage('en')
    expect(BUNDLED_FLOWS.map((f) => flowDescription(f, es))).toEqual([
      'Un CALL en cada drop',
      'Un CALL en cada drop y un hot cue donde empieza el outro',
      'Hot cue 8 compases antes',
      'Hot cue 16 compases antes',
      'Hot cue 16 compases después',
      'Inicio y 16 compases antes',
      'Inicio, antes del drop y donde empieza el outro',
      '16, 32 y 48 compases antes',
    ])
  })

  it('describes every shipped flow in every language', () => {
    for (const [lang, locale] of Object.entries(LOCALES)) {
      const descriptions = (locale.cueFlows as { description?: Record<string, unknown> })
        .description
      for (const f of BUNDLED_FLOWS)
        expect(descriptions?.[f.id], `${lang} ${f.id}`).toEqual(expect.stringMatching(/\S/))
    }
  })

  // The line promises the marks of the flow as Surco ships it: once the DJ edits the rules it
  // would describe a flow that no longer exists, and a flow of the DJ has no line at all.
  it('says nothing for a shipped flow the DJ edited or for a flow of the DJ', () => {
    const edited = { ...MIX_IN, rules: [{ ...MIX_IN.rules[0], bars: 32 }] }
    expect(flowDescription(edited, tr)).toBe('')
    expect(flowDescription(MY_FLOW, tr)).toBe('')
    expect(flowDescription({ ...MIX_IN, name: 'Festival' }, tr)).toBe('Hot cue 16 bars before')
  })
})
