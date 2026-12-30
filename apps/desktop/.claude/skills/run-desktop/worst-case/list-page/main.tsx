import { QueryClientProvider } from '@tanstack/react-query'
import { useMemo, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { resolveBindings } from '../../../../../src/shared/shortcutDefaults'
import { DATASETS } from './fixtures'

// The rows' only doors to the app: their wave and, in two of the player's columns, the file's
// facts. Everything else they ask for answers with nothing.
const wave = Array.from({ length: 100 }, (_, i) => 0.35 + 0.6 * Math.abs(Math.sin(i / 7) * Math.cos(i / 3)))
const answers: Record<string, unknown> = {
  platform: 'darwin',
  rowWaves: async (batch: { path: string; analysisPath?: string }[]) =>
    Object.fromEntries(batch.map((r) => [r.analysisPath ?? r.path, wave])),
  properties: async () => ({ codec: 'pcm_s24le', container: 'wav', sampleRateHz: 176400, bitDepth: 24, channels: 2, bitrateKbps: 8467.2 }),
}
Object.assign(window, { api: new Proxy(answers, { get: (o, k: string) => o[k] ?? (async () => null) }) })

const { default: i18n } = await import('../../../../../src/renderer/src/i18n')
await import('../../../../../src/renderer/src/index.css')
const { TrackList } = await import('../../../../../src/renderer/src/components/TrackList')
const { createQueryClient } = await import('../../../../../src/renderer/src/lib/queryClient')
const { SettingsProvider } = await import('../../../../../src/renderer/src/lib/settingsContext')
const { shownColumns, DEFAULT_COLUMNS, MENU_GROUPS } = await import('../../../../../src/renderer/src/lib/playerColumns')

const url = new URL(location.href)
const read = (key: string, fallback: string): string => url.searchParams.get(key) ?? fallback
const go = (key: string, value: string): void => {
  url.searchParams.set(key, value)
  location.href = url.href
}

const data = read('data', 'demo')
const view = read('view', 'list')
const width = read('w', view === 'list' ? '363' : '880')
const figure = read('fig', 'import')
const density = read('density', 'normal') as 'normal' | 'compact'
const lang = read('lang', 'es')
const locales = import.meta.glob('../../../../../src/renderer/src/i18n/locales/*.json')
const locale = Object.entries(locales).find(([path]) => path.endsWith(`/${lang}.json`))
if (locale) i18n.addResourceBundle(lang, 'translation', ((await locale[1]()) as { default: object }).default)
await i18n.changeLanguage(lang)
document.documentElement.dataset.theme = read('theme', 'dark')

const client = createQueryClient()
const bindings = resolveBindings()
const noop = (): void => {}

function Page(): React.JSX.Element {
  const set = useMemo(() => DATASETS[data](), [])
  const scroll = useRef<HTMLDivElement>(null)
  const [selected, setSelected] = useState<string | null>(read('sel', '') || null)
  const columns = view === 'player'
  return (
    <>
      <div
        ref={scroll}
        data-testid="worst-pane"
        data-density={columns ? 'compact' : density}
        style={{ width: Number(width), height: '100vh', overflowY: 'auto', isolation: 'isolate', background: 'var(--color-ink)', paddingBottom: 60, boxSizing: 'border-box' }}
      >
        <TrackList
          tracks={set.tracks}
          selectedId={selected}
          selectedIds={new Set(selected ? [selected] : [])}
          outputFormat="aiff"
          showWaves={read('waves', '1') === '1'}
          columns={columns}
          playerColumns={{ shown: shownColumns(read('cols', 'default') === 'all' ? MENU_GROUPS.flat() : DEFAULT_COLUMNS), widths: {} }}
          addedOf={set.added}
          playsOf={set.plays}
          bindings={bindings}
          onSelect={setSelected}
          onActivate={noop}
          onPlayKey={noop}
          onRemove={noop}
          onAcceptReview={noop}
          onPrefetch={noop}
          renderMenu={() => null}
          scrollRootRef={scroll}
          backupAtByPath={set.backups}
          playedPaths={set.played}
          matchingIds={set.matching}
          unsavedCueIds={set.unsavedCues}
          duplicateRankById={set.duplicates}
          noteOf={(t) => set.notes.get(t.id)}
          positions={set.positions}
          sideInfo={set.sides}
          onFoldSide={noop}
          reference={columns ? { bpm: 128, key: '8A' } : undefined}
          fitOf={columns ? set.fits : undefined}
          sortBy={figure as never}
        />
      </div>
      <Bar />
    </>
  )
}

function Segments({ name, value, options }: { name: string; value: string; options: [string, string][] }): React.JSX.Element {
  return (
    <div role="group" style={{ display: 'flex', background: '#d4d4d8', borderRadius: 8, padding: 2 }}>
      {options.map(([id, label]) => (
        <button
          key={id}
          type="button"
          data-testid={`worst-${name}-${id}`}
          aria-pressed={value === id}
          onClick={() => go(name, id)}
          style={{ font: '12px system-ui', padding: '4px 9px', borderRadius: 6, color: '#18181b', whiteSpace: 'nowrap', background: value === id ? '#fff' : 'transparent' }}
        >
          {label}
        </button>
      ))}
    </div>
  )
}

function Bar(): React.JSX.Element {
  return (
    <div data-testid="worst-bar" style={{ position: 'fixed', bottom: 10, left: '50%', transform: 'translateX(-50%)', display: 'flex', flexWrap: 'wrap', justifyContent: 'center', gap: 6, width: 'max-content', maxWidth: '98vw', zIndex: 50 }}>
      <Segments name="data" value={data} options={[['demo', 'Demo'], ['worst', 'Peor caso'], ['empty', 'Vacía'], ['one', 'Una'], ['many', '1.000']]} />
      <Segments name="view" value={view} options={[['list', 'Lista'], ['player', 'Reproductor']]} />
      <Segments name="w" value={width} options={view === 'list' ? [['300', '300'], ['363', '363'], ['480', '480']] : [['800', '800'], ['880', '880'], ['1280', '1280']]} />
      {view === 'list' ? (
        <Segments name="fig" value={figure} options={[['import', 'Duración'], ['bpm', 'BPM'], ['year', 'Año'], ['rating', 'Estrellas'], ['genre', 'Género'], ['album', 'Álbum'], ['trackNumber', 'Nº'], ['loudness', 'LUFS'], ['dateAdded', 'Añadida'], ['plays', 'Repr.']]} />
      ) : (
        <Segments name="cols" value={read('cols', 'default')} options={[['default', 'De serie'], ['all', 'Todas']]} />
      )}
      <Segments name="density" value={density} options={[['normal', 'Normal'], ['compact', 'Compacta']]} />
      <Segments name="waves" value={read('waves', '1')} options={[['1', 'Ondas'], ['0', 'Sin ondas']]} />
      <Segments name="theme" value={read('theme', 'dark')} options={[['dark', 'Oscuro'], ['light', 'Claro']]} />
      <Segments name="lang" value={lang} options={[['es', 'es'], ['de', 'de'], ['it', 'it']]} />
    </div>
  )
}

createRoot(document.getElementById('root') as HTMLElement).render(
  <QueryClientProvider client={client}>
    <SettingsProvider settings={{ density }}>
      <Page />
    </SettingsProvider>
  </QueryClientProvider>,
)
