# Salida de audio en Ajustes

**Goal:** the DJ picks in Settings › General which audio device Surco plays through, and every sound Surco makes (decks, mini player, editor, cue audition, trim audition, declick A/B) goes there. Default: the system's output.

**Approved design:** canvas https://claude.ai/artifact/TGuQFojyS4FqRbFUJC2852 . A field "Audio output" right under "Language" in the first section of the General tab, drawn with the existing `Select`. First option "System default", then a divider, then one option per connected output device, each on ONE line (no hint text beside any option). When the saved device is not connected, the trigger still shows its name, dimmed, with lucide's `Unplug` icon, and in the open menu that option is checked and carries the note "Not connected". No hint line under the field.

**Measured facts (Electron 45.2.1 spike, 13/12):**
- `navigator.mediaDevices.enumerateDevices()` returns `audiooutput` devices WITH labels and no permission prompt. It includes a pseudo device `deviceId: 'default'` labelled `Default - <name>`; Windows also lists `communications`. Both must be left out of the list (we offer our own "System default").
- macOS labels carry suffixes: `Studio Display Speakers (05ac:1114)`, `MacBook Pro Speakers (Built-in)`. Shown without them.
- `deviceId` is identical across two launches with the same profile.
- `AudioContext.prototype.setSinkId` exists; `setSinkId('')` = system default; an unknown id rejects with `NotFoundError`.
- The AudioContext's sampleRate follows the device; the decks decode at the context's rate, and a later `setSinkId` keeps the context's rate (Chromium resamples), so nothing has to be rebuilt.

## Global Constraints

- Work only in the worktree `/Users/vicent/code/surco/.claude/worktrees/salida-audio` (branch `salida-audio`).
- TDD: a failing test first, seen red, then the code. Tests say WHY. Selectors: `data-testid`.
- Comments: only "why" comments (project CLAUDE.md overrides the global zero-comment rule). No `—` (em dash) and no explanatory colon in any comment, UI string or commit.
- Commits: descriptive title only, no body, no prefix, no AI trailer. `git add <exact paths>`, never `-a`.
- Unused code goes in the same commit.
- Tests: from `apps/desktop`, `node /Users/vicent/code/surco/node_modules/vitest/vitest.mjs run <files>` (the worktree has no node_modules of its own; never run vitest from the repo root). Any whole-suite run, `tsc` or build goes through `lockf /tmp/surco-heavy.lock ...`.
- Types: `npx tsc -p tsconfig.web.json --noEmit`, `-p tsconfig.node.json --noEmit` and `-p tsconfig.scenarios.json --noEmit` from `apps/desktop` (bare `tsc` checks nothing). Lint: `npx biome lint src` whole, from `apps/desktop`.
- Never delete or move anything under the real home (`~/Library`, `~/Music`...). Never touch `~/Library/Pioneer`.
- Tutear in every language.
- The setting is machine-bound: device ids are this Mac's.

## Task 1: the `audioOutput` setting

Files: `apps/desktop/src/shared/types.ts`, `apps/desktop/src/main/settings.ts`, `apps/desktop/src/renderer/src/lib/settingsDraft.ts`, their tests.

- In `Settings` add, near `autoUpdates`:
  ```ts
  // The output device Surco plays through, null for the system's. The label is kept so the
  // field can still name a device that is unplugged.
  audioOutput: { id: string; label: string } | null
  ```
- Default `audioOutput: null` in `defaults`.
- Add `'audioOutput'` to `LOCAL_KEYS` with a why comment (a device id only exists on this Mac).
- Add `'audioOutput'` to `MACHINE_STATE_KEYS` so a restored backup keeps this machine's choice.
- `LocalDraft` gains `audioOutput: Settings['audioOutput']`, and `pickLocal` copies it.
- Tests: a saved `audioOutput` lands in the local file and not in the synced one when a settings folder is set (follow how existing tests check `betaUpdates`/`autoUpdates` local splitting); `replaceSettings` keeps the current `audioOutput` over the imported one; `pickLocal` carries it. Fix any existing test/fixture that builds a full `Settings` or `LocalDraft` literal and now misses the field.

## Task 2: `lib/audioOutput.ts`, routing and device list

File: `apps/desktop/src/renderer/src/lib/audioOutput.ts` + `audioOutput.test.ts`.

Exports:
```ts
export interface AudioSink { setSinkId(id: string): Promise<void> }
export interface OutputDevice { id: string; label: string }

// Every sound source registers here; returns the unregister.
export function routeAudio(sink: AudioSink): () => void
// Called by App with settings.audioOutput?.id ?? ''.
export function setAudioOutput(id: string): void
// Hook: the connected output devices, live.
export function useOutputDevices(): OutputDevice[]
export function outputLabel(raw: string): string
```
Behaviour:
- Module state: `chosen = ''` and a `Set<AudioSink>`.
- Applying to a sink: `sink.setSinkId(chosen)`; if it rejects, `sink.setSinkId('')` (rejection of that swallowed). So an unplugged device plays through the system's output instead of going silent or throwing.
- `routeAudio(sink)` adds it and applies only if `chosen !== ''` (no call when nothing was chosen, so the default path is untouched).
- `setAudioOutput(id)`: if equal to `chosen`, nothing; else store and apply to every registered sink.
- On `navigator.mediaDevices` `devicechange` (listener attached once, lazily on first `routeAudio`/`setAudioOutput`, guarded when `navigator.mediaDevices` is undefined as in jsdom): re-apply to every sink when `chosen !== ''`. This is what brings the sound back to the device when it is plugged in again.
- `useOutputDevices()`: `enumerateDevices()` on mount and on every `devicechange`; keep `kind === 'audiooutput'` and drop `deviceId` `'default'`, `'communications'` and `''`; map to `{ id, label: outputLabel(label) }`. Returns `[]` when `navigator.mediaDevices` is missing. Clean up the listener on unmount.
- `outputLabel`: strips one trailing ` (xxxx:xxxx)` hex USB id or ` (Built-in)` (case-insensitive). `"Studio Display Speakers (05ac:1114)"` → `"Studio Display Speakers"`, `"MacBook Pro Speakers (Built-in)"` → `"MacBook Pro Speakers"`, `"Speakers (Realtek(R) Audio)"` unchanged.
- Tests with fake sinks (`vi.fn()` returning promises) and a fake `navigator.mediaDevices` (an `EventTarget` with `enumerateDevices`): no `setSinkId` call while nothing is chosen; choosing routes every registered sink; a rejected id falls back to `''`; `devicechange` re-applies; unregistered sinks are left alone; the hook filters the pseudo devices and cleans labels. Reset module state between tests (export a test-only `resetAudioOutputForTests()` or use `vi.resetModules()`, whichever the codebase already does for module singletons).

## Task 3: every sound goes through `routeAudio`

Files: `renderer/src/App.tsx`, `renderer/src/hooks/usePlayer.ts`, `renderer/src/hooks/useMixDecks.ts`, `renderer/src/components/TrimSection.tsx`, `renderer/src/hooks/useDeclickAb.ts`, `renderer/src/hooks/useCueAudition.ts`.

- App: `useEffect(() => setAudioOutput(settings?.audioOutput?.id ?? ''), [settings?.audioOutput?.id])`.
- The shared `<audio>` element (`usePlayer.ts` `audioRef`, rendered in App): register it once when mounted, unregister on unmount.
- `useMixDecks` `mixer()`: register the new `AudioContext` right after creating it; unregister where the context is closed (line ~2483 `ctx?.close()`). Element voices are routed through this context (`createMediaElementSource`), so they need nothing.
- `TrimSection` audition `new Audio`, `useDeclickAb` pair, `useCueAudition` `load()`: register on creation, unregister where each is already stopped/torn down.
- Before editing, `grep -rn "new Audio\|new AudioContext\|<audio" src/renderer/src --include=*.ts --include=*.tsx` (non-test) and route ANY other source found too; list them in the report.
- Tests: at least one per kind proving the source is registered with the chosen sink (mock `../lib/audioOutput` or spy `setSinkId` on the created element/context), and that App calls `setAudioOutput` with the setting's id. jsdom has no `setSinkId`: give the fakes one.

## Task 4: the field in Settings › General

Files: `components/settings/GeneralTab.tsx` (+ test), `lib/settingsSearchIndex.ts`, the 8 locales in `i18n/locales/`.

- After the Language `SettingsField`, a `SettingsField label={tr('settings.audioOutput')} searchId="audioOutput"` holding a `Select testid="settings-audio-output"`:
  - options: `{ value: '', label: tr('settings.audioOutputSystem') }`, then each device of `useOutputDevices()` as `{ value: id, label }`, the first device with `divided: true`.
  - value: `local.audioOutput?.id ?? ''`.
  - When `local.audioOutput` is set and its id is not among the devices: append an option `{ value: id, label: local.audioOutput.label, icon: Unplug, note: tr('settings.audioOutputAway') }` (first-of-devices rule for `divided` still applies) so the trigger shows the unplug icon with the saved name and the open menu shows the note. If the `Select` cannot dim the trigger text for that case, leave the text as is; do not add props to `Select` for it.
  - onChange: `''` → `patchLocal('audioOutput', null)`; else `patchLocal('audioOutput', { id, label })` with the device's cleaned label.
- Add `'audioOutput'` after `'language'` in `SETTINGS_IDS` general list.
- i18n keys under `settings`, in every locale:
  | locale | audioOutput | audioOutputSystem | audioOutputAway |
  |---|---|---|---|
  | en | Audio output | System default | Not connected |
  | es | Salida de audio | Predeterminada del sistema | Sin conectar |
  | ca | Sortida d'àudio | Predeterminada del sistema | Sense connectar |
  | de | Audioausgabe | Systemstandard | Nicht verbunden |
  | fr | Sortie audio | Par défaut du système | Non connectée |
  | it | Uscita audio | Predefinita di sistema | Non collegata |
  | pt-BR | Saída de áudio | Padrão do sistema | Desconectada |
  | ja | オーディオ出力 | システムのデフォルト | 未接続 |
- Tests (GeneralTab): lists System default plus the connected devices with cleaned labels and without the pseudo `default` device; picking a device stages `{ id, label }`; picking System default stages `null`; a saved device that is not connected still shows its name in the trigger and the "Not connected" note in the menu. The i18n test suites in `i18n/*.test.ts` must stay green (usedKeys etc.).
