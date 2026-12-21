# Compartir flujos de marcado Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A DJ exports a cue flow as a `.surcoflow` file or a `https://getsurco.app/marcar#…` link, another DJ imports it into Surco (menu, drop, double click, `surcoapp://` link), and the website draws shared flows and lists a curated set.

**Architecture:** One versioned JSON package (`shared/cueFlowPackage.ts`) wrapped as a file or as base64url in a link. Every way in funnels through main (`main/cueFlowIncoming.ts`), which sends the package text to the renderer on one channel; App unpacks it and opens Settings › Cues with the flow handed to `CuesTab`, which adds it to the draft. The website reuses `apps/desktop/src/shared` for the package, the example track and the plan, and a synced copy of the desktop's rule words.

**Tech Stack:** Electron, React 19, TypeScript, i18next, Vitest, electron-builder, Vite (web, Vercel).

**Spec:** `docs/superpowers/specs/2026-12-21-compartir-flujos-design.md` (boceto https://claude.ai/artifact/4RFqKo7h9pNqQrbvUs1w5c)

## Global Constraints

- Package: `{ "surcoflow": 1, "flow": { "name", "markPoint", "rules", "foreign"? } }`; no `id`, no description, no machine settings, never «Tu forma de marcar».
- Link to share: `https://getsurco.app/marcar#<base64url of the package JSON>`. App link: `surcoapp://flow/<same base64url>`. Never register or accept `surco://` from outside (it is `MEDIA_SCHEME`).
- Import adds a flow with a new id at the end, selects it in Settings › Cues, never sets it as default, never overwrites; same rules as an existing flow selects that one; name taken gets ` 2`, ` 3`… No confirmation. Settings has no ⌘Z; «Borrar flujo» removes it.
- Copy in all eight desktop locales and eight web locales, tuteo, no em dash, no explanatory colon. Menu labels exactly «Copiar enlace», «Exportar archivo…», «Importar archivo…»; tooltip «Enlace copiado»; web «Abrir en Surco», «Descargar archivo», «¿No se abre? Descarga Surco», «Maneras de marcar».
- Platforms: macOS, Windows NSIS and appx get file association + protocol; Linux AppImage gets neither. Only macOS is tested; say so.
- Comments only for why (project CLAUDE.md). data-testid on every new control.
- Heavy tasks (whole suite, builds, test app) under `lockf /tmp/surco-heavy.lock`, suites with `caffeinate -dims` and a fake `HOME`; never two at once. Run vitest from the package dir, not filtered by path from the repo root. tsc with the three tsconfigs (`tsconfig.web.json`, `.node`, `.scenarios`) and `tsc --build`.
- Never touch the real rekordbox folder; the test app uses a profile whose `rekordboxDbPath` does not exist; test apps never activate (Escritorio 2).

## Review Focus

1. A link pasted with trailing junk (chat apps add `)`, `.`, line breaks, or percent-encode `#`) should still import or fail with the «no es un flujo» notice, never crash or import half a flow. Test in Task 2.
2. A package from a newer Surco (`surcoflow: 2`) or with rules this Surco does not know: version above → «actualiza Surco» notice; unknown rule inside a v1 package → kept in `foreign`, not dropped. Test in Task 2.
3. Cold launch by double click or link: the package arrives before the window exists and must not be lost. Test in Task 4.
4. Importing while Settings › Cues is already open with unsaved typing in the flow name: the draft keeps the typed name and gains the new flow. Test in Task 5.
5. A big or hostile file dropped with `.surcoflow` extension (binary, 50 MB): refused with the notice, no hang. Cap at 256 KB in main. Test in Task 4.

---

### Task 1: Example track in shared

Behavior-preserving move so the web can draw a flow with the same code.

**Files:**
- Create: `apps/desktop/src/shared/cueExampleTrack.ts`
- Modify: `apps/desktop/src/renderer/src/lib/cueExample.ts` (lines 16-81 move out), its importers
- Test: existing `cueExample` tests stay green; move tests of the moved exports next to the new file

**Interfaces:**
- Produces: `EXAMPLE_GRID`, `exampleBar`, `EXAMPLE_POINT_BAR`, `EXAMPLE_DROP`, `EXAMPLE_DURATION_MS`, `EXAMPLE_PHRASES`, `EXAMPLE_STRONG`, `EXAMPLE_WAVE`, `EXAMPLE_TRACK`, `examplePlan(flow: CueFlow): FlowOutcome` from `shared/cueExampleTrack.ts`, unchanged.

- [ ] **Step 1:** Move the block, update every import (no re-export shim), run desktop tests touching cue examples and the three tsc configs. Expected: all pass, no behavior change.
- [ ] **Step 2:** Commit `Move the cue example track to shared`.

### Task 2: Flow package

**Files:**
- Create: `apps/desktop/src/shared/cueFlowPackage.ts`, `apps/desktop/src/shared/cueFlowPackage.test.ts`
- Modify: `apps/desktop/src/shared/cueFlows.ts` (export the body normalizer)

**Interfaces:**
- Produces:
  - `export const CUE_FLOW_PACKAGE_VERSION = 1`
  - `export type SharedFlow = Omit<CueFlow, 'id'>`
  - `export function packCueFlow(flow: CueFlow, name: string): string` — JSON text; `name` is the display name (translated for an untouched bundled flow, caller passes `flowName(flow, t)`).
  - `export type Unpacked = { ok: true; flow: SharedFlow } | { ok: false; reason: 'invalid' | 'newer' }`
  - `export function unpackCueFlow(text: string): Unpacked`
  - `export function cueFlowWebLink(pack: string): string`, `export function cueFlowAppLink(pack: string): string`
  - `export function packOfLink(link: string): string | null` — accepts the web link, the app link or a bare fragment; tolerant of surrounding whitespace, trailing `).,;` and percent-encoded `#` / `%23`; returns the JSON text or null.
  - `export function addImportedFlow(flows: CueFlow[], incoming: SharedFlow, newId: string, nameOf: (f: CueFlow) => string): { flows: CueFlow[]; id: string }`
  - In `cueFlows.ts`: `export function normalizeFlowBody(raw: Record<string, unknown>): SharedFlow` (the existing `rulesOf` + name/markPoint handling of `normalizeCueFlows`, which then uses it).

- [ ] **Step 1: Write the failing tests** in `cueFlowPackage.test.ts`:
  - `round-trips every bundled flow`: for each `BUNDLED_FLOWS` f, `unpackCueFlow(packCueFlow(f, 'X'))` equals `{ ok: true, flow: { name: 'X', markPoint: f.markPoint, rules: f.rules } }`.
  - `never carries the id`: `JSON.parse(packCueFlow(f, 'X')).flow.id` is undefined; `surcoflow` is `1`.
  - `refuses a newer package`: `unpackCueFlow('{"surcoflow":2,"flow":{"rules":[]}}')` → `{ ok: false, reason: 'newer' }`.
  - `refuses what is not a flow`: `''`, `'null'`, `'{"surcoflow":1}'`, `'{"surcoflow":1,"flow":{"rules":"x"}}'`, `'\u0000PNG'` → `reason: 'invalid'`.
  - `keeps a rule it does not know`: a v1 package with one known rule and `{ from: 'future-thing' }` → `flow.foreign` holds the unknown rule at its position.
  - `link round-trip with non-ASCII names`: name `'Entrada à 32 ×3 «ñ»'`; `packOfLink(cueFlowWebLink(p)) === p` and same for `cueFlowAppLink`; web link starts with `https://getsurco.app/marcar#`, app link with `surcoapp://flow/`; the fragment matches `/^[A-Za-z0-9_-]+$/`.
  - `link pasted by a chat`: `packOfLink(link + ').')`, `packOfLink(' ' + link + '\n')`, `packOfLink(link.replace('#', '%23'))` all return `p`; `packOfLink('surco://media/x')`, `packOfLink('surcoapp://other/abc')`, `packOfLink('https://getsurco.app/marcar#@@@')` return null.
  - `addImportedFlow appends, never overwrites`: result has the old flows untouched plus one with `newId` last; returned id is `newId`.
  - `addImportedFlow renames a taken name`: names `'Mi flujo'` and `'Mi flujo 2'` exist → new one is `'Mi flujo 3'` (compare with `nameOf`, so a bundled flow's translated name counts).
  - `addImportedFlow reuses same rules`: incoming with the rules and markPoint of an existing flow → flows unchanged, id of that flow.
- [ ] **Step 2:** Run `npx vitest run src/shared/cueFlowPackage.test.ts` from `apps/desktop`. Expected: FAIL, module missing.
- [ ] **Step 3:** Implement. base64url over UTF-8 bytes with `TextEncoder`/`btoa` (works in Node and browsers), no padding. Unpack: `JSON.parse` in try; `surcoflow` must be an integer ≥ 1 (above `CUE_FLOW_PACKAGE_VERSION` → `newer`); `flow` must be an object with array `rules`; then `normalizeFlowBody`. Same-rules check compares `markPoint`, `rules`, `foreign` as `cueFlowName.ts` `rulesOf` does.
- [ ] **Step 4:** Run the test file and `src/shared/cueFlows.test.ts`. Expected: PASS.
- [ ] **Step 5:** Commit `Pack a cue flow as a versioned file and link`.

### Task 3: Rule sentence

The web must say each rule in the same words as Settings.

**Files:**
- Create: `apps/desktop/src/shared/cueRuleSentence.ts`, `apps/desktop/src/renderer/src/components/cueRuleSentence.test.tsx`

**Interfaces:**
- Produces: `export function cueRuleSentence(rule: CueRule, t: (key: string, params?: Record<string, unknown>) => string, language: string): string` using only `settings.cueFlows.*` keys, reading as the rule row reads (origin, direction, bars, repeat, when, place, colour name if the row shows one, «cada» lists via `Intl.ListFormat`).

- [ ] **Step 1: Write the failing test** `reads like its row`: for every rule of every `BUNDLED_FLOWS` flow, in `es` and `en`, render `CueRuleRow` with that rule and compare its visible text (select labels included, whitespace collapsed, icons and buttons without text excluded) with `cueRuleSentence(rule, i18n.t, lng)`.
- [ ] **Step 2:** Run it from `apps/desktop`. Expected: FAIL, module missing.
- [ ] **Step 3:** Implement from `CueRuleRow.tsx` (lines ~140-170 and ~340-500 build the words today). Do not change `CueRuleRow`.
- [ ] **Step 4:** Run. Expected: PASS for all bundled rules in both languages.
- [ ] **Step 5:** Commit `Say a cue rule in the words of its row`.

### Task 4: Ways in through main

**Files:**
- Create: `apps/desktop/src/main/cueFlowIncoming.ts`, `apps/desktop/src/main/cueFlowIncoming.test.ts`
- Modify: `apps/desktop/src/main/index.ts` (`second-instance` ~500, `open-file` ~1512, `openFilesFromArgv` ~1518, IPC registration), `apps/desktop/src/main/exportIpc.ts` (export/import dialogs), `apps/desktop/src/preload/index.ts`, `apps/desktop/src/preload/api.ts`, `apps/desktop/src/main/locales/*.json` (dialog titles, filter name), `apps/desktop/electron-builder.yml`, `apps/desktop/build/appx-manifest.xml`

**Interfaces:**
- Consumes: `packOfLink`, `unpackCueFlow` (Task 2).
- Produces:
  - main: `export const CUE_FLOW_EXT = '.surcoflow'`, `export const CUE_FLOW_MAX_BYTES = 256 * 1024`, `export function cueFlowArgs(argv: string[], exists: (p: string) => boolean): { files: string[]; links: string[] }`, `export function routeCueFlow(text: string, deps: OpenedFileDeps-like with send: (text: string) => void and pending: string[]): void`, `export async function readCueFlowFile(path: string): Promise<string | null>` (null when not `.surcoflow`, over the cap, or unreadable).
  - IPC: `cueFlow:pending` → `string[]` (drains); push channel `cue-flow` with the package text (a link is turned into package text in main with `packOfLink`; a link that yields null is sent as `''` so the renderer shows «no es un flujo»); `cueFlow:openFile(path)` → void (drop); `dialog:importCueFlow` → void (open dialog filtered to `surcoflow`, then same route); `dialog:exportCueFlow(text: string, baseName: string)` → `string | null` (save dialog, `<baseName>.surcoflow`, name sanitized like `dialog:exportQualityReport`).
  - preload `window.api`: `takePendingCueFlows(): Promise<string[]>`, `onCueFlow(cb: (text: string) => void): () => void`, `openCueFlowFile(path: string): Promise<void>`, `importCueFlow(): Promise<void>`, `exportCueFlow(text: string, baseName: string): Promise<string | null>`.
  - `filesFromArgv` keeps returning audio only.

- [ ] **Step 1: Write failing tests** in `cueFlowIncoming.test.ts`:
  - `argv splits files and links`: `['Surco.exe','--x','C:\\a.surcoflow','surcoapp://flow/abc','C:\\b.mp3']` → `{ files: ['C:\\a.surcoflow'], links: ['surcoapp://flow/abc'] }`; `surco://media/x` is not a link.
  - `cold launch keeps the package`: `routeCueFlow` with no window pushes to `pending` and calls `createWindow` once ready; with a loading window also pends; with a loaded window calls `send`.
  - `refuses big or foreign files`: `readCueFlowFile` on a 300 KB `.surcoflow` temp file → null; on `x.json` → null; on a valid one → its text. Temp files under `os.tmpdir()` only.
  - In `exportIpc.test.ts`: `dialog:exportCueFlow` writes the text to the chosen path with `.surcoflow`; cancelled → null.
- [ ] **Step 2:** Run from `apps/desktop`. Expected: FAIL.
- [ ] **Step 3:** Implement and wire: macOS `app.on('open-url')` registered at module load next to `open-file`; `app.setAsDefaultProtocolClient('surcoapp')` only when `app.isPackaged`; `open-file` sends `.surcoflow` to `readCueFlowFile` → `routeCueFlow`, everything else to today's `openFile`; Windows argv and `second-instance` go through `cueFlowArgs`. electron-builder: `fileAssociations` gains `ext: surcoflow`, `name: Surco flow`, `role: Editor`, `rank: Owner`; top-level `protocols: [{ name: Surco, schemes: [surcoapp] }]` (check the comment at line ~60 about list form and AppImage; keep Linux out). appx manifest: `uap:Extension` `windows.protocol` (`surcoapp`) and `windows.fileTypeAssociation` (`.surcoflow`).
- [ ] **Step 4:** Run the tests and the three tsc configs. Expected: PASS.
- [ ] **Step 5:** Commit `Take shared cue flows in from files, drops and surcoapp links`.

### Task 5: Settings › Cues

**Files:**
- Modify: `apps/desktop/src/renderer/src/components/settings/CuesTab.tsx` (+ menu ~291, … menu ~354), `apps/desktop/src/renderer/src/components/SettingsModal.tsx`, `apps/desktop/src/renderer/src/hooks/useOverlays.ts`, `apps/desktop/src/renderer/src/App.tsx` (drop ~2227, open-files effect ~7353), `apps/desktop/src/renderer/src/i18n/locales/*.json`
- Test: `CuesTab.test.tsx`, an App-level or `useOverlays` test for the incoming flow, i18n key tests

**Interfaces:**
- Consumes: Task 2 package API, Task 4 `window.api` additions, `flowName` from `lib/cueFlowName.ts`.
- Produces: `openSettings(tab?: SettingsTab, program?: DjProgram, incoming?: SharedFlow)`; `ActiveModal` settings gains `incoming?: SharedFlow`; `CuesTab` prop `incoming?: SharedFlow`.

- [ ] **Step 1: Write failing tests:**
  - CuesTab `copies a link to the flow`: open …, click `cue-flow-copy-link` → `window.api.copyText` called once with a string starting `https://getsurco.app/marcar#` whose `packOfLink` unpacks to the shown flow and its shown name; tooltip `Enlace copiado` visible on `cue-flow-more`.
  - CuesTab `exports the flow`: click `cue-flow-export` → `window.api.exportCueFlow(pack, flowName)` called.
  - CuesTab `+ always opens a menu with Importar archivo…`: with no learned or track offer, clicking `cue-flow-add` opens the menu; `cue-flow-import` calls `window.api.importCueFlow`.
  - CuesTab `adds an incoming flow and selects it`: `incoming` given → `patch('cueFlows', …)` once with the flow appended, picker shows its name, `activeCueFlow` not patched.
  - CuesTab `keeps the typed name when a flow comes in` (Review Focus 4): while renaming, an `incoming` arrives → the renamed flow keeps the typed name in the patch.
  - App/overlays `opens Cues with what arrives`: a valid package on `onCueFlow` → settings modal on `cues` with `incoming`; `''` or invalid → toast `app-error` «Este archivo no es un flujo de Surco.»; newer → toast `app-notice` «Este flujo es de una versión más nueva de Surco. Actualiza Surco para abrirlo.»
  - Drop: a dropped `.surcoflow` among audio files → `openCueFlowFile` for it and `addToWorkingList` only for the audio.
- [ ] **Step 2:** Run from `apps/desktop`. Expected: FAIL.
- [ ] **Step 3:** Implement. … menu order: Poner por defecto, Cambiar nombre, line, Copiar enlace, Exportar archivo…, line, Restablecer/Borrar flujo. + menu: Nuevo flujo, Desde cómo marcas, Desde «pista», line, Importar archivo…. Tooltip uses the existing `Tooltip` for ~1.5 s. `incoming` applied in an effect keyed on the object, new id with the same generator `create()` uses. Translate the five new strings into the eight locales.
- [ ] **Step 4:** Run tests, lint, three tsc configs. Expected: PASS.
- [ ] **Step 5:** Commit `Share and import cue flows from Settings`.

### Task 6: Surco in the app (verification, no code unless it finds a bug)

- [ ] Build and launch the test app (heavy lock, fake profile, Escritorio 2). Real gestures: copy link and paste it in a text editor; export, then drop the file on the window; double-click the file in Finder; open `surcoapp://flow/…` from the browser with Surco closed and open. 3× crops of both menus and the tooltip in `en` and `es` at real width. Note Windows and Linux as untested.
- [ ] Fix what fails, each fix with its test and its own commit.

### Task 7: Web, shared code and rule words

**Files:**
- Modify: `apps/web/tsconfig.json` and `apps/web/vite.config.ts` (path alias `@surco/shared/*` → `../desktop/src/shared/*`, like `@surco/grid-engine-impl`)
- Create: `apps/web/scripts/syncCueFlowWords.ts`, `apps/web/src/i18n/cueFlows/<lng>.json` (8 files), `apps/web/src/lib/cueFlowWords.test.ts`

**Interfaces:**
- Produces: per-language JSON holding the desktop locale's `settings.cueFlows` and `cueFlows` subtrees only; `loadCueFlowWords(lng: Language): Promise<TFunctionLike>` in `apps/web/src/lib/cueFlowWords.ts`.

- [ ] **Step 1: Failing test** `stays in sync with Surco`: for each language, the web file deep-equals the two subtrees of `apps/desktop/src/renderer/src/i18n/locales/<lng>.json` (`pt-BR` maps to `pt-BR.json` both sides).
- [ ] **Step 2:** Run from `apps/web`. Expected: FAIL.
- [ ] **Step 3:** Write the script (`npm run sync:cue-words` in `apps/web/package.json`), run it, implement `loadCueFlowWords` with `import.meta.glob` like `i18n/index.ts`.
- [ ] **Step 4:** Run tests, web lint, `tsc --build`. Expected: PASS.
- [ ] **Step 5:** Commit `Give the web the words Surco uses for cue rules`.

### Task 8: Web, /marcar page

**Files:**
- Create: `apps/web/src/components/SharedFlow.tsx`, `apps/web/src/components/FlowWave.tsx`, tests beside them
- Modify: `apps/web/src/routes.tsx`, `apps/web/src/i18n/locales/*.json`, `apps/web/src/lib/sitemap.ts` (keep `/marcar` out of the sitemap, `noindex`)

**Interfaces:**
- Consumes: `packOfLink`, `unpackCueFlow`, `cueFlowAppLink` (Task 2), `examplePlan`, `EXAMPLE_WAVE`, `EXAMPLE_DURATION_MS`, `EXAMPLE_DROP` (Task 1), `cueRuleSentence` (Task 3), `loadCueFlowWords` (Task 7), `flowDescription`-equivalent: shipped description only when rules equal a `BUNDLED_FLOWS` flow.
- Produces: `<FlowWave flow={SharedFlow} height={number} />` (wave + cue lines in their rekordbox colours from `shared/rekordboxCueColors.ts`, letters A–H for hot cues); route `/marcar` (single, not localized; language = saved `surco_lang`, else browser language if the site has it, else `en`).

- [ ] **Step 1: Failing tests:**
  - `draws what Surco would mark`: for a bundled flow packed in the hash, the page shows its name, the shipped description, one row per rule with `cueRuleSentence`, and `FlowWave` cue positions equal `examplePlan(flow)` hot cue ms / `EXAMPLE_DURATION_MS`.
  - `own flow has no description`: edited rules → no description line.
  - `buttons`: «Abrir en Surco» href equals `cueFlowAppLink(pack)`; «Descargar archivo» produces a Blob of the pack text named `<name>.surcoflow`; «¿No se abre? Descarga Surco» always visible and links to the download page.
  - `bad hash`: invalid → message and link to Maneras de marcar; newer → message to update Surco.
  - `hashchange` re-renders the new flow.
- [ ] **Step 2:** Run from `apps/web`. Expected: FAIL.
- [ ] **Step 3:** Implement following the boceto artboard «Web, getsurco.app/marcar#…» and the web's own components (`Header`, `Footer`, tokens in `index.css`).
- [ ] **Step 4:** Run tests, lint, build web. Expected: PASS.
- [ ] **Step 5:** Commit `Draw a shared cue flow on the website`.

### Task 9: Web, Maneras de marcar

**Files:**
- Create: `apps/web/src/components/MarkingWays.tsx`, `apps/web/src/lib/markingWays.ts`, tests
- Modify: `apps/web/src/lib/nav.ts` (`markingWays: localized('/maneras-de-marcar', '/marking-ways')`), `apps/web/src/routes.tsx`, `apps/web/src/components/Header.tsx` or `Footer.tsx` (link, following how `guide` is linked), `apps/web/src/i18n/locales/*.json` (title, intro, meta), sitemap

**Interfaces:**
- Consumes: Tasks 1, 2, 3, 7, 8 (`FlowWave`).
- Produces: `MARKING_WAYS: Array<{ bundled: string } | { pack: string }>` in `markingWays.ts`. It starts with the ids of the bundled flows (packed per page language with their translated name); Vicent adds `{ pack }` entries from links users send.

- [ ] **Step 1: Failing tests:** every entry resolves to a pack that unpacks `ok`; each row links its name to `/marcar#…` of that pack and «Abrir en Surco» to `cueFlowAppLink`; page exists in all eight languages with title «Maneras de marcar» (es) and is in the sitemap.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement following the boceto artboard «Web, Maneras de marcar».
- [ ] **Step 4:** Run tests, lint, build. Expected: PASS.
- [ ] **Step 5:** Commit `List curated ways of marking on the website`.

### Task 10: Close

- [ ] Headless 3× captures of `/marcar#…` and `/maneras-de-marcar` (es, en, 390 px and 1280 px), dark and light.
- [ ] Whole desktop suite and web suite (heavy lock, `caffeinate -dims`, fake HOME, check exit code), lint desktop and web, three tsc configs and `tsc --build`, web build.
- [ ] `/code-review low`, fix everything it finds, merge to local `main` without push. The release with «Copiar enlace» waits until `/marcar` is deployed; Vicent decides the tag.
