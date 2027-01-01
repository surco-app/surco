import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { rowBox } from './components/ListRow'
import { EDITOR_SCROLL } from './components/SectionStrip'
import { FOOTER_BAR } from './components/SplitButton'
import { SEARCH_ROW } from './components/TrackListHeader'
import {
  PRIMARY_BUTTON,
  PRIMARY_BUTTON_SMALL,
  SECONDARY_BUTTON,
  SECONDARY_BUTTON_SMALL,
} from './lib/buttons'
import { WINDOW_SCROLL, WINDOW_SCROLL_BLEED } from './lib/windowScroll'

const root = fileURLToPath(new URL('.', import.meta.url))
const sources = (readdirSync(root, { recursive: true }) as string[])
  .filter((f) => f.endsWith('.tsx') && !f.endsWith('.test.tsx'))
  .map((f) => f.split('\\').join('/'))

function offenders(pattern: RegExp, allowed: (match: string) => boolean): string[] {
  return sources.flatMap((file) =>
    [...readFileSync(join(root, file), 'utf8').matchAll(pattern)]
      .map((m) => m[0])
      .filter((m) => !allowed(m))
      .map((m) => `${file}: ${m}`),
  )
}

describe('a disabled control looks the same on every screen, so «not yet» reads at a glance', () => {
  it('dims every disabled control to 40%', () => {
    expect(offenders(/disabled:opacity-\d+/g, (m) => m === 'disabled:opacity-40')).toEqual([])
  })
})

const TEXT_SIZE =
  /(?<![\w-])text-(xs|sm|base|lg|[2-9]?xl|label|section|figure|\[\d+(?:\.\d+)?px\])(?![\w-])/g
const TYPE_SCALE = new Set([
  'text-label',
  'text-xs',
  'text-section',
  'text-sm',
  'text-base',
  'text-xl',
  'text-figure',
])
const OVER_THE_WAVE = new Set([
  'components/CueWave.tsx',
  'components/CueWaveDetail.tsx',
  'components/SpectrumGlimpse.tsx',
])

describe('type comes in six sizes plus the big figure, each with one job, so hierarchy reads the same everywhere', () => {
  it('sizes every text from the scale', () => {
    expect(
      sources.flatMap((file) =>
        [...readFileSync(join(root, file), 'utf8').matchAll(TEXT_SIZE)]
          .map((m) => m[0])
          .filter((m) => !TYPE_SCALE.has(m) && !(m === 'text-[10px]' && OVER_THE_WAVE.has(file)))
          .map((m) => `${file}: ${m}`),
      ),
    ).toEqual([])
  })

  it('emphasises with semibold at most', () => {
    expect(offenders(/(?<![\w-])font-bold(?![\w-])/g, () => false)).toEqual([])
  })
})

const DURATIONS = new Set(['duration-120', 'duration-200', 'duration-240'])
const SEARCH_HIT_FADE = 'components/SettingsModal.tsx: duration-500'
const NOT_A_RESPONSE = [
  'spectrum-scan',
  'skeleton-sweep',
  'progress-sweep',
  'vinyl-spin',
  'donate-pop-in',
  'blocked-shake',
  'top-progress',
  'star-punch',
  'empty-disc-ping',
  'empty-disc-in',
  'empty-copy-in',
  'result-new',
  'line-wash',
  'line-ink',
  'allow-discrete',
  '--progress',
  'marquee-dist',
  'auto-working',
]

describe('everything that answers the user moves on one curve and three durations, so the app feels of a piece', () => {
  it('times every transition in the components from the three durations', () => {
    expect(
      offenders(/(?<![\w-])duration-(?:\d+|\[[^\]]+\])/g, (m) => DURATIONS.has(m)).filter(
        (m) => m !== SEARCH_HIT_FADE,
      ),
    ).toEqual([])
  })

  it('eases every transition in the components with the standard curve', () => {
    expect(
      offenders(/(?<![\w-])ease-(?:out|in-out|in|linear|\[[^\]]+\])(?![\w-])/g, () => false),
    ).toEqual([])
  })

  it('times and eases every responsive animation in the stylesheet from the tokens', () => {
    const css = readFileSync(join(root, 'index.css'), 'utf8')
    const literal = css
      .split('\n')
      .filter(
        (line) =>
          /^\s*(transition|animation)(-duration)?\s*:/.test(line) ||
          /^\s+[a-z-]+\s+[\d.]+m?s/.test(line),
      )
      .filter((line) =>
        /\d(?:\.\d+)?m?s\b|cubic-bezier|\bease\b/.test(line.replace(/var\([^)]*\)/g, '')),
      )
      .filter((line) => !NOT_A_RESPONSE.some((name) => line.includes(name)))
    expect(literal).toEqual([])
  })

  it('gives a bare Tailwind transition the fast duration and the standard curve, so an untimed hover cannot drift off the scale', () => {
    const css = readFileSync(join(root, 'index.css'), 'utf8')
    const theme = css.slice(css.indexOf('@theme {'), css.indexOf('}', css.indexOf('@theme {')))
    expect(theme).toContain('--default-transition-duration: var(--duration-fast);')
    expect(theme).toContain('--default-transition-timing-function: var(--ease-standard);')
  })
})

const scripts = (readdirSync(root, { recursive: true }) as string[])
  .filter((f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f))
  .map((f) => f.split('\\').join('/'))
  .filter((f) => f !== 'lib/motion.ts')

describe('motion written in script reads the tokens, so a retuned token moves the whole app', () => {
  it('writes no literal curve, no millisecond transition and no numeric animation duration', () => {
    const literal = scripts.flatMap((file) =>
      [
        ...readFileSync(join(root, file), 'utf8').matchAll(
          /cubic-bezier\(|duration:\s*\d+,\s*easing|['"`][^'"`\n]*\b\d+ms\b[^'"`\n]*['"`]/g,
        ),
      ].map((m) => `${file}: ${m[0]}`),
    )
    expect(literal).toEqual([])
  })
})

describe('every window has the same 16 px corners, so a dialog reads as a window wherever it opens', () => {
  it('rounds every ModalShell panel with rounded-2xl', () => {
    const corners = sources.flatMap((file) =>
      [...readFileSync(join(root, file), 'utf8').matchAll(/<ModalShell\b[\s\S]*?>/g)].flatMap((m) =>
        [...m[0].matchAll(/(?<![\w-])rounded(?:-[a-z0-9]+)?(?![\w-])/g)]
          .map((r) => r[0])
          .filter((r) => r !== 'rounded-2xl')
          .map((r) => `${file}: ${r}`),
      ),
    )
    expect(corners).toEqual([])
  })
})

function openingTags(code: string, marker: string): string[] {
  const tags: string[] = []
  for (let at = code.indexOf(marker); at !== -1; at = code.indexOf(marker, at + 1)) {
    const open = code.lastIndexOf('<', at)
    let depth = 0
    let end = open
    for (; end < code.length; end++) {
      const ch = code[end]
      if (ch === '{') depth++
      else if (ch === '}') depth--
      else if (ch === '>' && depth === 0) break
    }
    tags.push(code.slice(open, end + 1))
  }
  return tags
}

describe('a menu row is highlighted with corners parallel to its menu, so the two curves nest', () => {
  it('rounds every menu item with 4 px inside the 8 px menu and its 4 px inset', () => {
    const items = sources.flatMap((file) =>
      openingTags(readFileSync(join(root, file), 'utf8'), 'role="menuitem').flatMap((tag) =>
        [...tag.matchAll(/(?<![\w:-])rounded(?:-[a-z0-9]+)?(?![\w-])/g)]
          .map((r) => r[0])
          .filter((r) => r !== 'rounded')
          .map((r) => `${file}: ${r}`),
      ),
    )
    expect(items).toEqual([])
  })
})

const BARS = new Set(['components/Toolbar.tsx', 'components/TrackListHeader.tsx'])

function iconsLargerThanTheirText(code: string): string[] {
  const lines = code.split('\n')
  const found: string[] = []
  lines.forEach((line, i) => {
    const indent = line.length - line.trimStart().length
    if (!/^<[a-z]+\b/.test(line.trimStart())) return
    const tag = openingTags(code.slice(code.split('\n', i).join('\n').length), '<')[0] ?? ''
    if (tag.endsWith('/>') || !/(?<![\w:-])(text-label|text-xs)(?![\w-])/.test(tag)) return
    for (let j = i + tag.split('\n').length; j < lines.length; j++) {
      const child = lines[j]
      const at = child.length - child.trimStart().length
      if (child.trim() && at <= indent && !/^[{})]/.test(child.trimStart())) break
      const icon = /<([A-Z]\w+)\b[^>]*?className="[^"]*?\bh-(3\.5|4)\b/.exec(child)
      if (icon && at <= indent + 4) found.push(`${j + 1}: ${icon[1]} h-${icon[2]}`)
    }
  })
  return found
}

describe('an icon is as big as the text it sits beside, so neither shouts over the other', () => {
  it('keeps every line icon beside 11 or 12 px text at 12 px, outside the toolbars', () => {
    expect(
      sources
        .filter((file) => !BARS.has(file))
        .flatMap((file) =>
          iconsLargerThanTheirText(readFileSync(join(root, file), 'utf8')).map(
            (m) => `${file}:${m}`,
          ),
        ),
    ).toEqual([])
  })
})

const PRESS = /(?<![\w:-])press(?![\w-])/
const NOT_A_BUTTON_ROLE = /\brole="(?:menuitem\w*|option|tab)"/
const ROW_BUTTONS = new Set([
  'components/ActivityPanel.tsx: data-testid="activity-child"',
  'components/ActivityPanel.tsx: data-testid="activity-row"',
  'components/CueGridControls.tsx: data-testid="cues-grid-double"',
  'components/CueGridControls.tsx: data-testid="cues-grid-half"',
  'components/DiscogsPanel.tsx: data-testid="discogs-result"',
  'components/SplitSideSearch.tsx: data-testid="split-side-result"',
  'components/DiscogsPanel.tsx: data-testid="discogs-track"',
  'components/HelpModal.tsx: data-testid={`help-q-*`}',
  'components/LibrarySection.tsx: data-testid={testid}',
  'components/PlaylistTree.tsx: data-testid="playlists-create"',
  'components/PlaylistTree.tsx: data-testid={`playlists-folder-*`}',
  'components/SectionHeader.tsx: data-testid="section-header-fold"',
  'components/SectionHeader.tsx: onClick={toggle}',
  'components/SourceTree.tsx: data-testid={`source-node-*`}',
  'components/TagListBulkField.tsx: data-testid={`*-per-track-toggle`}',
])
const FIELD_WIDE_TRIGGERS = new Set([
  'components/FilterBar.tsx: data-testid={`*-trigger`}',
  'components/PlaylistsField.tsx: data-testid="playlists-summary"',
  'components/Select.tsx: data-testid={testid}',
])
const HIGHLIGHT_PAINTED_ABOVE = new Set(['components/SegmentedControl.tsx: data-testid={`*-*`}'])
const ALREADY_TRANSFORMED = new Set([
  "components/CueWave.tsx: aria-label={t('cueWave.call', { time: formatTime(c.ms / 1000) })}",
  "components/CueWave.tsx: aria-label={t('cueWave.hotCue', { letter: h.letter })}",
  'components/DeclickSection.tsx: data-testid="declick-mark"',
  'components/FieldInsertMenu.tsx: data-testid={`field-insert-*`}',
  "components/TrackList.tsx: aria-label={tr('player.play')}",
  'components/TrackList.tsx: onClick={() => {',
])
const BACKDROPS = new Set([
  'components/FieldInsertMenu.tsx: data-testid="field-insert-backdrop"',
  'components/VinylCompare.tsx: data-testid="vinyl-compare-backdrop"',
  'components/FilterBar.tsx: data-testid={`*-backdrop`}',
  'components/ModalShell.tsx: data-testid={backdropTestId}',
  'components/RecorderOptions.tsx: data-testid="recorder-options-backdrop"',
  'components/Select.tsx: data-testid={`*-backdrop`}',
  'components/rail/Rail.tsx: data-testid="source-rail-menu-backdrop"',
  "components/SourceTree.tsx: aria-label={tr('common.close')}",
  'components/TrackContextMenu.tsx: data-testid="track-menu-backdrop"',
  'components/TrackListHeader.tsx: data-testid="list-column-order-menu-backdrop"',
  'components/ViewMenu.tsx: data-testid="view-menu-backdrop"',
])
const COVER_AREAS = new Set([
  'components/CoverPicker.tsx: data-testid="cover-zoom"',
  'components/CoverPicker.tsx: data-testid="cover-pick"',
])
const WORDS_IN_A_SENTENCE = new Set([
  'components/ActivityPanel.tsx: onClick={() => openUrl(part)}',
  'components/ConvertFooter.tsx: data-testid="verify-open-originals"',
  'components/SearchResults.tsx: onClick={onOpenSettings}',
])
const UNPRESSED = [
  ROW_BUTTONS,
  FIELD_WIDE_TRIGGERS,
  HIGHLIGHT_PAINTED_ABOVE,
  ALREADY_TRANSFORMED,
  BACKDROPS,
  COVER_AREAS,
  WORDS_IN_A_SENTENCE,
]

const CLASS_STRING = /\bconst (\w+) =\s*(['"`])([\s\S]*?)\2/g
const EXPORTED_CLASS_STRING = /\bexport const (\w+) =\s*(['"`])([\s\S]*?)\2/g
const exportedClasses = new Map(
  (readdirSync(root, { recursive: true }) as string[])
    .filter((f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f))
    .flatMap((f) => [...readFileSync(join(root, f), 'utf8').matchAll(EXPORTED_CLASS_STRING)])
    .map((m) => [m[1], m[3]]),
)

function carriesPress(text: string, local: Map<string, string>, seen = new Set<string>()): boolean {
  if (PRESS.test(text)) return true
  return [...text.matchAll(/\b[A-Za-z_]\w*\b/g)].some(([name]) => {
    if (seen.has(name)) return false
    seen.add(name)
    const value = local.get(name) ?? exportedClasses.get(name)
    return value !== undefined && carriesPress(value, local, seen)
  })
}

function buttonName(tag: string): string | undefined {
  return /\b(?:data-testid|aria-label|onClick)=(?:"[^"]*"|\{[^\n]*)/
    .exec(tag)?.[0]
    .replace(/\$\{[^}]*\}/g, '*')
}

describe('a button gives way the instant it is pressed, so the app answers on pointer-down instead of on release', () => {
  it('scales every compact button in the components with press, outside the listed rows, backdrops and transformed marks', () => {
    const unpressed = sources
      .filter((file) => file.startsWith('components/'))
      .flatMap((file) => {
        const code = readFileSync(join(root, file), 'utf8')
        const local = new Map([...code.matchAll(CLASS_STRING)].map((m) => [m[1], m[3]]))
        return openingTags(code, '<button')
          .filter((tag) => /^<button\s/.test(tag) && !NOT_A_BUTTON_ROLE.test(tag))
          .filter((tag) => !carriesPress(tag, local))
          .map((tag) => `${file}: ${buttonName(tag)}`)
          .filter((key) => !UNPRESSED.some((list) => list.has(key)))
      })
    expect(unpressed).toEqual([])
  })
})

const FIELDS_IN_SETTINGS = new Set([
  'components/settings/CuesTab.tsx: data-testid="cue-flow-picker"',
  'components/settings/ShortcutsTab.tsx: data-testid={`shortcut-record-*`}',
])
const AT_REST_BOX =
  /(?<![\w:/[-])(?:border(?:-[trblxy])?|bg-\[var\(--color-(?:panel|panel-2|field|line|line-strong|accent-soft)\)\])(?![\w-])/g

function classesOf(text: string, local: Map<string, string>, seen = new Set<string>()): string {
  return [
    text,
    ...[...text.matchAll(/\b[A-Za-z_]\w*\b/g)].flatMap(([name]) => {
      if (seen.has(name)) return []
      seen.add(name)
      const value = local.get(name) ?? exportedClasses.get(name)
      return value === undefined ? [] : [classesOf(value, local, seen)]
    }),
  ].join(' ')
}

// Settings speaks the decks' flat language: an action is a word, and its hover and its press
// say it is a button. A border or a fill at rest made Export, Show folder or Clear cache read
// as fields or as the screen's one primary action, and every tab drew its own box for the same
// kind of button. Only the controls that are fields (a select, the shortcut recorder) keep the
// border that a field needs to be seen (WCAG 1.4.11).
describe('a secondary action in Settings is a bare word, so a box never says «field» or «primary» about it', () => {
  it('draws no settings button with a border or a fill at rest, outside the controls that are fields', () => {
    const boxed = sources
      .filter((file) => file.startsWith('components/settings/'))
      .flatMap((file) => {
        const code = readFileSync(join(root, file), 'utf8')
        const local = new Map([...code.matchAll(CLASS_STRING)].map((m) => [m[1], m[3]]))
        return openingTags(code, '<button')
          .filter((tag) => /^<button\s/.test(tag) && !NOT_A_BUTTON_ROLE.test(tag))
          .filter((tag) => [...classesOf(tag, local).matchAll(AT_REST_BOX)].length > 0)
          .map((tag) => `${file}: ${buttonName(tag)}`)
          .filter((key) => !FIELDS_IN_SETTINGS.has(key))
      })
    expect(boxed).toEqual([])
  })
})

const FLOAT = 'shadow-[var(--shadow-float)]'
const SURFACE_MODULE = 'lib/floatSurface.ts'
const NOT_A_MENU = new Set([
  'components/ActivityPanel.tsx: activity-panel',
  'components/CoverPicker.tsx: <img>',
  'components/CueGridLoupe.tsx: cue-grid-loupe',
  'components/MixDecks.tsx: <span>',
  'components/Player.tsx: player',
  'components/Tooltip.tsx: tooltip',
])
const OPENS_AT_ONCE = new Set([
  'components/LostFilesList.tsx: lost-menu',
  'components/CueDeck.tsx: cues-pad-colours',
  'components/CuesSection.tsx: cues-menu',
  'components/MetaMoreMenu.tsx: meta-more-submenu',
  'components/SourceTree.tsx: source-tree-menu',
  'components/SourceTree.tsx: source-tree-take-to-programs',
  'components/TrackContextMenu.tsx: track-menu',
  'components/TrackContextMenu.tsx: track-menu-playlists',
  'components/TrackContextMenu.tsx: track-menu-search-on-sites',
  'components/TrackContextMenu.tsx: track-menu-take-to-programs',
  'components/TrackContextMenu.tsx: testid',
  'components/TrackListHeader.tsx: list-column-order-menu',
  'components/ViewMenu.tsx: view-menu',
  'components/rail/Rail.tsx: source-rail-menu',
])
const DRAWN_BOX = /(?<![\w:/[-])(?:border(?:-[trblxy])?|ring(?:-\d)?|outline)(?![\w-])/g

function floatName(tag: string): string {
  const testid = /\bdata-testid=([^\n]*)/.exec(tag)
  if (testid) return testid[1].replace(/\$\{[^}]*\}/g, '*').replace(/[{}`"]/g, '')
  return /\brole="([^"]*)"/.exec(tag)?.[1] ?? `<${/^<(\w+)/.exec(tag)?.[1]}>`
}

function floatingElements(): { key: string; classes: string }[] {
  return sources.flatMap((file) => {
    const code = readFileSync(join(root, file), 'utf8')
    const local = new Map([...code.matchAll(CLASS_STRING)].map((m) => [m[1], m[3]]))
    return openingTags(code, 'className=')
      .map((tag) => ({ key: `${file}: ${floatName(tag)}`, classes: classesOf(tag, local) }))
      .filter(({ classes }) => classes.includes(FLOAT))
  })
}

// Menus had drifted into three looks: some on panel with a strong border, some on panel-2 with
// a faint one, and the cue editor's own with 6 px corners that broke the 8 px menu around
// 4 px rows. Every one of them also drew a border on top of the floating shadow, which already
// rings the surface with a 1 px hairline, so they all showed a doubled edge. One surface now
// draws whatever floats over the content and goes away: the panel tone, 8 px corners, the
// shadow and its ring, nothing else.
describe('every menu and popover floats on one surface, so they all read as the same kind of thing', () => {
  it('rings the floating shadow with its own hairline in both themes', () => {
    const css = readFileSync(join(root, 'index.css'), 'utf8')
    const definitions = [...css.matchAll(/--shadow-float:([^;]*);/g)].map((m) => m[1])
    expect(definitions).toHaveLength(1)
    expect(definitions[0]).toMatch(/0 0 0 1px var\(--color-line\)/)
  })

  it('defines the surface once, with the panel tone, 8 px corners and the floating shadow, and no box of its own', () => {
    const surface = exportedClasses.get('FLOAT_SURFACE') ?? ''
    expect(readFileSync(join(root, SURFACE_MODULE), 'utf8')).toContain('FLOAT_SURFACE')
    expect(surface.split(/\s+/)).toEqual(
      expect.arrayContaining(['rounded-lg', 'bg-[var(--color-panel)]', FLOAT]),
    )
    expect(surface.match(DRAWN_BOX) ?? []).toEqual([])
    expect(classesOf('MENU_SURFACE', new Map()).split(/\s+/)).toContain('p-1')
  })

  it('draws every menu and popover with the shared surface, outside the floating things that are no menu', () => {
    const own = floatingElements()
      .filter(({ classes }) => !/\b(?:FLOAT|MENU)_SURFACE\b/.test(classes))
      .map(({ key }) => key)
      .filter((key) => !NOT_A_MENU.has(key))
    expect(own).toEqual([])
    const literal = sources
      .filter((file) => readFileSync(join(root, file), 'utf8').includes(FLOAT))
      .sort()
    expect(literal).toEqual([...new Set([...NOT_A_MENU].map((key) => key.split(':')[0]))].sort())
  })

  it('adds no border, ring, other corners or other fill to the surface where it is used', () => {
    const boxed = floatingElements()
      .filter(({ key }) => !NOT_A_MENU.has(key))
      .flatMap(({ key, classes }) =>
        [
          ...(classes.match(DRAWN_BOX) ?? []),
          ...(classes.match(/(?<![\w:/[-])rounded(?:-[a-z0-9]+)?(?![\w-])/g) ?? []).filter(
            (r) => r !== 'rounded-lg',
          ),
          ...(classes.match(/(?<![\w:/[-])bg-\[var\(--color-[\w-]+\)\]/g) ?? []).filter(
            (bg) => bg !== 'bg-[var(--color-panel)]',
          ),
        ].map((m) => `${key}: ${m}`),
      )
    expect(boxed).toEqual([])
  })

  it('grows a menu opened from a control out of that control, and opens a right-click menu at once', () => {
    const still = floatingElements()
      .filter(({ key }) => !NOT_A_MENU.has(key) && !OPENS_AT_ONCE.has(key))
      .filter(({ classes }) => !/\banimate-pop-flat\b/.test(classes) || !/\borigin-/.test(classes))
      .map(({ key }) => key)
    const popping = floatingElements()
      .filter(({ key, classes }) => OPENS_AT_ONCE.has(key) && /\banimate-/.test(classes))
      .map(({ key }) => key)
    expect([...still, ...popping]).toEqual([])
  })
})

// Some twenty files wrote the filled button by hand, each with its own height, corners and
// weight, so the main action looked different in every window.
describe('the main action of a view is one button, drawn from lib/buttons', () => {
  // Pieces that are not that button: the two halves of a split one, the pills and the key of a
  // review that keep the size of the row they sit in.
  const NOT_THE_MAIN_ACTION = new Set([
    'components/CuesBatchSection.tsx',
    'components/CuesSection.tsx',
    'components/GridFitControl.tsx',
    'components/RekordboxAwaitingPill.tsx',
    'components/ReviewRun.tsx',
  ])

  it('fills no other button with the accent by hand', () => {
    expect(
      offenders(
        /['"`][^'"`\n]*\bpress\b[^'"`\n]*(?<![\w-:])bg-\[var\(--color-accent\)\](?!\/)[^'"`\n]*\bp[xy]-[^'"`\n]*['"`]/g,
        () => false,
      ).filter((o) => !NOT_THE_MAIN_ACTION.has(o.split(': ')[0])),
    ).toEqual([])
  })
})

describe('a tick', () => {
  // Drawn by hand in fourteen places, four of them had lost the accent and the size.
  it('is the common Checkbox everywhere', () => {
    expect(
      offenders(/type="checkbox"/g, () => false).filter(
        (o) => !o.startsWith('components/Checkbox.tsx'),
      ),
    ).toEqual([])
  })
})

describe('a window opens with one title bar', () => {
  it('draws the line under the title only in ModalHeader', () => {
    expect(
      offenders(/-mx-6 -mt-6 [^'"`\n]*border-b/g, () => false).filter(
        (o) => !o.startsWith('components/ModalHeader.tsx'),
      ),
    ).toEqual([])
  })

  // Windows with a header of their own. The alerts are a question and its answers, as on
  // macOS, so a title bar and a ✕ would be a third answer.
  const OWN_HEADER = new Map([
    ['components/ConfirmDialog.tsx', 'an alert: a question and its answers'],
    ['components/QuitConfirm.tsx', 'an alert: a question and its answers'],
    ['components/MusicReview.tsx', 'alerts on the ConfirmDialog panel: a question, or a result'],
    ['components/CommandPalette.tsx', 'the search field is its top edge'],
    ['components/MoveToModal.tsx', 'a step of the palette, drawn like it'],
    ['components/CoverLightbox.tsx', 'the cover fills the window'],
    ['components/SettingsModal.tsx', 'the tab sidebar runs to the top edge'],
    ['components/DonateNudgeModal.tsx', 'the count is its heading, and no catalog has a title'],
    ['components/OnboardingWizard.tsx', 'each step brings its heading, and a first run no ✕'],
  ])

  it('gives every other window the common title and its close button', () => {
    const windows = sources.filter((file) =>
      readFileSync(join(root, file), 'utf8').includes('<ModalShell'),
    )
    expect(windows.length).toBeGreaterThan(OWN_HEADER.size)
    expect(
      windows
        .filter((file) => !OWN_HEADER.has(file))
        .filter((file) => {
          const text = readFileSync(join(root, file), 'utf8')
          return !text.includes('<ModalHeader') || !text.includes('<ModalCloseButton')
        }),
    ).toEqual([])
  })
})

// «Guardar 12 pistas en sus bibliotecas» is wider than the narrowest editor: a button of a
// panel takes two lines there instead of running past the edge.
describe('the main action of a panel fits the narrowest editor', () => {
  it('lets the words of a small main button wrap', () => {
    expect(PRIMARY_BUTTON_SMALL).not.toMatch(/whitespace-nowrap|truncate/)
  })
})

// The bar's reserved place inside a scroller made each window's content end 9 px before its
// footer, and every window took it back its own way or not at all.
describe('what scrolls inside a window ends where its footer does', () => {
  it('takes the margins of its scroller from the shared piece', () => {
    const windows = sources.filter((file) =>
      /<ModalHeader|aria-modal/.test(readFileSync(join(root, file), 'utf8')),
    )
    const byHand = windows.filter((file) =>
      /['"`][^'"`\n]*-mx-\d[^'"`\n]*overflow-y-auto/.test(readFileSync(join(root, file), 'utf8')),
    )
    expect(byHand).toEqual([])
  })

  // The line between two rows touched the left edge of the box and stopped 9 px short of the
  // right one.
  it('insets the rows of the pasted tracklist the same at both sides of their box', () => {
    const css = readFileSync(join(root, 'index.css'), 'utf8')
    const gutter = Number(css.match(/::-webkit-scrollbar \{\s*width: (\d+)px/)?.[1])
    const modal = readFileSync(join(root, 'components/PasteTracklistModal.tsx'), 'utf8')
    const right = Number(modal.match(/ml-3 mr-\[(\d+)px\]/)?.[1])
    expect(right + gutter).toBe(12)
  })

  // Chromium draws the corner of a text box that can be resized as a white square once the
  // page styles its scrollbars.
  it('gives the corner that resizes a text box the colour of the theme', () => {
    const css = readFileSync(join(root, 'index.css'), 'utf8')
    expect(css).toMatch(/::-webkit-resizer \{[^}]*var\(--color-scrollbar-hover\)/)
    expect(css).toMatch(/::-webkit-scrollbar-corner \{\s*background: transparent/)
  })

  it('cancels the 9 px the page reserves for the bar', () => {
    const css = readFileSync(join(root, 'index.css'), 'utf8')
    const gutter = Number(css.match(/::-webkit-scrollbar \{\s*width: (\d+)px/)?.[1])
    const px = (scroll: string, side: string) =>
      Number(scroll.match(new RegExp(`${side}-\\[(\\d+)px\\]`))?.[1])
    expect(px(WINDOW_SCROLL, '-mr')).toBe(8 + gutter)
    expect(px(WINDOW_SCROLL_BLEED, 'pr')).toBe(24 - gutter)
  })
})

// Cancel, Back, Redo or Adjust wore a box of their own in each window and panel, so beside the
// filled main action they read as a second main action, or as a field. A secondary button is a
// word in the accent, the same height as the main one beside it; only the controls that are
// not that word keep the edge they need to be seen.
describe('a secondary button is a bare word in the accent, windows included', () => {
  // Controls that are not that word: fields and the swatches of a colour, the chips and pills
  // of a row, the options of a choice, the steppers and the mark over the wave, the deck's
  // headphones toggle, and the quiet face of the footer's main button with its menu beside it.
  const NOT_A_SECONDARY_WORD = new Set([
    'components/CueFlowPreview.tsx: data-testid="cue-preview-track"',
    'components/CueRuleRow.tsx: data-testid={`*-color-*`}',
    'components/CuesSection.tsx: data-testid="cues-colour"',
    'components/RenameModal.tsx: data-testid={`rename-token-*`}',
    'components/RekordboxAwaitingPill.tsx: data-testid="rekordbox-awaiting-pill"',
    'components/QueuePill.tsx: data-testid="queue-pill"',
    'components/ExportModal.tsx: data-testid={`export-*`}',
    'components/TrimSection.tsx: data-testid={`trim-apply-*`}',
    'components/TrimSection.tsx: data-testid={`trim-nudge-back-*`}',
    'components/TrimSection.tsx: data-testid={`trim-nudge-forward-*`}',
    'components/TrimSection.tsx: data-testid={`trim-audition-*`}',
    'components/TrimSection.tsx: data-testid={`trim-clear-*`}',
    'components/ZoomStepper.tsx: data-testid={testids.out}',
    'components/ZoomStepper.tsx: data-testid={testids.reset}',
    'components/ZoomStepper.tsx: data-testid={testids.in}',
    'components/MixDecks.tsx: data-testid={`mix-phones-cue-*`}',
    'components/ExportButton.tsx: data-testid="process-btn"',
    'components/DoneMenu.tsx: data-testid="done-more"',
  ])
  const BOXED = /(?<![\w:/[-])border border-\[var\(--color-(?:line-strong|line|accent)\)\]/

  it('defines the secondary pair beside the main one, at its height and with no box', () => {
    for (const [secondary, primary] of [
      [SECONDARY_BUTTON, PRIMARY_BUTTON],
      [SECONDARY_BUTTON_SMALL, PRIMARY_BUTTON_SMALL],
    ]) {
      expect(secondary).toContain('text-[var(--color-accent)]')
      expect(secondary).not.toMatch(/(?<![\w:/[-])(?:border|bg-)/)
      expect(secondary).not.toMatch(/(^|\s)-m[xylr]?-/)
      for (const size of primary.match(/(?<![\w:/[-])(?:py|text)-[\w.]+/g) ?? []) {
        expect(secondary.split(/\s+/)).toContain(size)
      }
    }
  })

  it('draws no button or link with a border by hand, outside the controls that are not a secondary word', () => {
    const boxed = sources.flatMap((file) => {
      const code = readFileSync(join(root, file), 'utf8')
      const local = new Map([...code.matchAll(CLASS_STRING)].map((m) => [m[1], m[3]]))
      return [...openingTags(code, '<button'), ...openingTags(code, '<a ')]
        .filter((tag) => /^<(?:button|a)\s/.test(tag) && !NOT_A_BUTTON_ROLE.test(tag))
        .filter((tag) => BOXED.test(classesOf(tag, local)))
        .map((tag) => `${file}: ${buttonName(tag)}`)
        .filter((key) => !NOT_A_SECONDARY_WORD.has(key))
    })
    expect(boxed).toEqual([])
  })

  // Cancel and Undo of the USB and transfer windows were written by hand in the colour of the
  // text, so the same word was blue in one window and white in the next.
  it('writes no button of a window by hand at the size of the shared pieces', () => {
    const byHand = sources.flatMap((file) => {
      const code = readFileSync(join(root, file), 'utf8')
      const local = new Map([...code.matchAll(CLASS_STRING)].map((m) => [m[1], m[3]]))
      return (
        openingTags(code, '<button')
          .filter((tag) => !NOT_A_BUTTON_ROLE.test(tag))
          // The red fill of an action that destroys is its own piece.
          .filter((tag) => !tag.includes('DIALOG_DESTRUCTIVE'))
          .filter((tag) => {
            const classes = classesOf(tag, local).split(/\s+/)
            return (
              ['rounded-lg', 'py-2', 'text-sm'].every((c) => classes.includes(c)) &&
              (classes.includes('px-3') || classes.includes('px-4'))
            )
          })
          .map((tag) => `${file}: ${buttonName(tag)}`)
      )
    })
    expect(byHand).toEqual([])
  })

  it('cancels a confirmation with the shared piece', () => {
    expect(readFileSync(join(root, 'components/ConfirmDialog.tsx'), 'utf8')).toContain(
      'SECONDARY_BUTTON',
    )
    expect(exportedClasses.has('DIALOG_CANCEL')).toBe(false)
  })
})

const source = (file: string): string => readFileSync(join(root, file), 'utf8')

describe('text lands on whole pixels, so a line is the same height wherever it is used', () => {
  it.each([
    ['label', 16],
    ['section', 20],
  ])('gives text-%s a line of its own instead of the one of whatever holds it', (size, px) => {
    expect(source('index.css')).toContain(`--text-${size}--line-height: ${px}px;`)
  })
})

describe('the panels sit on a 16 px grid, so the content of each starts on one line from top to bottom', () => {
  const px = (classes: string, utility: string): number => {
    const value = classes.match(new RegExp(`(?:^| )${utility}-(\\[(\\d+)px\\]|[\\d.]+)(?= |$)`))
    if (!value) throw new Error(`${utility} missing in ${classes}`)
    return value[2] ? Number(value[2]) : Number(value[1]) * 4
  }

  it('starts a track, a search result and their placeholders 16 px into their column', () => {
    expect(px(rowBox(false), 'px') + 8).toBe(16)
    expect(px(SEARCH_ROW, 'px')).toBe(8)
  })

  it('starts what a search says under its results on the line of the results', () => {
    const results = source('components/SearchResults.tsx')
    const notices = results.slice(results.indexOf('export function SearchNotices'))
    const lines = [...notices.matchAll(/<p[^>]*className="([^"]*text-xs[^"]*)"/g)].map((m) => m[1])
    expect(lines).toHaveLength(3)
    for (const line of lines) expect(px(line, 'px')).toBe(16)
  })

  it('ends the button of the footer under the fields it converts, 32 px from each edge', () => {
    const SCROLL_BAR = 9
    expect(px(EDITOR_SCROLL, 'pl')).toBe(32)
    expect(px(EDITOR_SCROLL, 'pr') + SCROLL_BAR).toBe(32)
    expect(px(FOOTER_BAR, 'px')).toBe(32)
  })

  it('runs the title strip over the same padding, so its words line up with the fields', () => {
    const strip = source('components/SectionStrip.tsx')
    const pad = px(EDITOR_SCROLL, 'pr')
    expect(strip).toContain(`-ml-8 -mr-[${pad}px]`)
    expect(strip).toContain(`pr-[${pad}px] pl-8`)
  })
})
