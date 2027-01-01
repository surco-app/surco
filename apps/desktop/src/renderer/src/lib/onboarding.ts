import { DEFAULT_FIELDS } from '../../../shared/defaults'
import { LIBRARY_PROGRAMS, type LibraryProgram } from '../../../shared/djProgram'
import {
  DEFAULT_EDITOR_SECTIONS,
  type EditorSectionId,
  type EditorSectionPref,
  normalizeEditorSections,
} from '../../../shared/editorSections'
import type { Settings } from '../../../shared/types'
import { isPlaylistField, PLAYLIST_FIELDS } from './fields'
import { buildSettingsPatch, type LocalDraft, type SyncedDraft } from './settingsDraft'

// What the DJ says they do with a track's audio, asked as plain intent rather than by
// naming the editor's sections directly. Each intent reveals the sections that serve it
// (and, for 'quality', turns on the spectrogram); an unpicked intent leaves its sections
// hidden so a metadata-only DJ never meets the audio-surgery tools. 'quality' is always
// offered; the metadata sections themselves are never optional (the product's core).
export type AudioIntent = 'restore' | 'level' | 'quality'

// Which sections each audio intent brings into view. Metadata sections (form, properties,
// quality, output) are always kept, so they aren't listed here.
const INTENT_SECTIONS: Record<AudioIntent, EditorSectionId[]> = {
  // Repairing a vinyl rip: trim the dead air, then heal the clicks.
  restore: ['trim', 'declick'],
  // Sizing the gain for a set.
  level: ['normalize'],
  // The verdict lives in the quality section, which is always shown — this intent only
  // unfolds it and switches on the spectrogram (see buildOnboardingPatch).
  quality: [],
}

// The sections that are part of the product's core and never hidden by the wizard,
// whatever audio intents are (or aren't) picked.
const ALWAYS_SHOWN: EditorSectionId[] = [
  'library',
  'form',
  'properties',
  'quality',
  'cues',
  'matching',
  'output',
]

// Turns the DJ's audio intents into an editor-section layout: sections an intent asks for
// stay visible, the always-shown core stays visible, everything else is hidden. Order and
// per-section fold defaults come from DEFAULT_EDITOR_SECTIONS so the reworked wizard can't
// drift from Settings → Editor. Fold state is left at those defaults — the quality intent
// carries its weight through showSpectrum (see buildOnboardingPatch), not by unfolding.
export function deriveEditorSections(intents: AudioIntent[]): EditorSectionPref[] {
  const revealed = new Set<EditorSectionId>(ALWAYS_SHOWN)
  for (const intent of intents) {
    for (const id of INTENT_SECTIONS[intent]) revealed.add(id)
  }
  return DEFAULT_EDITOR_SECTIONS.map((section) => ({
    ...section,
    ...(revealed.has(section.id) ? {} : { hidden: true }),
  }))
}

// The wizard stages its edits in the same drafts the Settings modal uses, plus the
// audio-intent question that only exists here. seededIntents and the settings the
// wizard opened with make a re-run diffable: only what the DJ toggled is applied.
interface OnboardingDrafts {
  synced: SyncedDraft
  local: LocalDraft
  // What the DJ does with the audio, which decides the editor's visible sections and
  // whether the spectrogram is on.
  audioIntents: AudioIntent[]
  seededIntents: AudioIntent[]
  settings: Pick<Settings, 'hasSeenOnboarding' | 'editorSections'>
}

// A re-run edits the DJ's own layout instead of rebuilding it: only the intents that
// changed against their seeded value touch the hidden flag of the sections they
// govern. Order, folds and ungoverned sections (otherTags) pass through untouched, so
// finishing an untouched wizard is a no-op.
function applyIntentDelta(
  current: EditorSectionPref[],
  seeded: AudioIntent[],
  picked: AudioIntent[],
): EditorSectionPref[] {
  const hideBySection = new Map<EditorSectionId, boolean>()
  for (const intent of Object.keys(INTENT_SECTIONS) as AudioIntent[]) {
    if (seeded.includes(intent) === picked.includes(intent)) continue
    for (const id of INTENT_SECTIONS[intent]) hideBySection.set(id, !picked.includes(intent))
  }
  return current.map((section) => {
    const hide = hideBySection.get(section.id)
    if (hide === undefined) return section
    // hidden is only ever present as true (normalizeEditorSections' shape) — reveal
    // by dropping the key, not by writing hidden: false.
    return { id: section.id, open: section.open, ...(hide ? { hidden: true } : {}) }
  })
}

// Whether the editor layout is already the DJ's own: after a wizard run on this machine,
// or arriving through the synced settings from another one (hasSeenOnboarding is per
// machine, editorSections is not). Only a layout still at the defaults is rebuilt.
function layoutConfigured(
  settings: Pick<Settings, 'hasSeenOnboarding' | 'editorSections'>,
): boolean {
  if (settings.hasSeenOnboarding) return true
  return (
    JSON.stringify(normalizeEditorSections(settings.editorSections)) !==
    JSON.stringify(normalizeEditorSections(DEFAULT_EDITOR_SECTIONS))
  )
}

export function shouldShowOnboarding(settings: Pick<Settings, 'hasSeenOnboarding'>): boolean {
  return !settings.hasSeenOnboarding
}

// What the intent checkboxes start as. First run over a default layout: unpicked (except the spectrum-backed
// quality) so the new DJ's editor stays minimal until they opt in. Re-run: read back
// from the sections each intent governs, so finishing untouched changes nothing —
// restore owns two sections and only seeds picked when both are visible, leaving a
// hand-arranged half state alone.
export function seedAudioIntents(
  settings: Pick<Settings, 'hasSeenOnboarding' | 'showSpectrum' | 'editorSections'>,
): AudioIntent[] {
  if (!layoutConfigured(settings)) return settings.showSpectrum ? ['quality'] : []
  const visible = (id: EditorSectionId): boolean =>
    settings.editorSections.find((s) => s.id === id)?.hidden !== true
  const intents: AudioIntent[] = []
  if (visible('trim') && visible('declick')) intents.push('restore')
  if (visible('normalize')) intents.push('level')
  if (settings.showSpectrum) intents.push('quality')
  return intents
}

// Passing null means the user skipped: we only flag the wizard as seen so it
// never reappears (and, on a first run, name files from their tags), leaving the
// existing settings untouched.
export function buildOnboardingPatch(
  drafts: OnboardingDrafts | null,
  settings: Pick<Settings, 'hasSeenOnboarding' | 'editorSections'> | undefined = drafts?.settings,
): Partial<Settings> {
  const newcomer = settings !== undefined && !layoutConfigured(settings)
  if (!drafts) return { ...(newcomer ? { autoApplyFilename: true } : {}), hasSeenOnboarding: true }
  return {
    // The shared serialization — trim/clamp/gating rules included — so a field (or a
    // rule) added to the Settings save path can never miss the wizard's.
    ...buildSettingsPatch(drafts.synced, drafts.local),
    // The spectrogram is the payload of the "check quality" intent; without it a
    // metadata-only DJ isn't paying for the analysis pass.
    showSpectrum: drafts.audioIntents.includes('quality'),
    // First run builds the layout from the defaults (the shipped new-user behavior,
    // otherTags included); a re-run, or a first run on a machine that synced a layout
    // in, applies only what the DJ toggled onto their own.
    // Normalized first: a store that predates a section (upgraded install) would
    // otherwise miss that section's hide entirely, since applyIntentDelta only ever
    // touches sections already in the list it's given.
    editorSections: layoutConfigured(drafts.settings)
      ? applyIntentDelta(
          normalizeEditorSections(drafts.settings.editorSections),
          drafts.seededIntents,
          drafts.audioIntents,
        )
      : deriveEditorSections(drafts.audioIntents),
    ...(newcomer ? { autoApplyFilename: true } : {}),
    hasSeenOnboarding: true,
  }
}

export function buildAdoptedPatch(
  local: Pick<Settings, 'outputDir' | 'engineLibraryDir' | 'traktorNmlPath'>,
): Partial<Settings> {
  return {
    outputDir: local.outputDir,
    engineLibraryDir: local.engineLibraryDir,
    traktorNmlPath: local.traktorNmlPath,
    hasSeenOnboarding: true,
  }
}

// The form is still the one Surco ships, give or take the playlist fields that are added
// on their own when a DJ program is found. A form that differs is the DJ's own, even on a
// machine where the wizard never ran (it synced in, or came back from a backup).
function formUntouched(settings: Pick<Settings, 'visibleFields'>): boolean {
  const own = settings.visibleFields.filter((f) => !isPlaylistField(f))
  return JSON.stringify(own) === JSON.stringify(DEFAULT_FIELDS)
}

// The grouping field follows the answer to "do you group your music?": no groups, no row
// in the form. A new DJ always gets the answer applied; a DJ who already has a layout or
// a form of their own only when the answer changed, because they may use the field with
// no quick buttons. A field that leaves the form stops being required, as in Settings:
// required and hidden would hold every conversion back with nothing to fill.
export function groupingFieldPatch(
  groups: readonly string[],
  settings: Pick<
    Settings,
    'hasSeenOnboarding' | 'editorSections' | 'groupingPresets' | 'visibleFields' | 'requiredFields'
  >,
): Pick<Settings, 'visibleFields' | 'requiredFields'> {
  const { visibleFields, requiredFields } = settings
  const grouped = groups.length > 0
  const newcomer = !layoutConfigured(settings) && formUntouched(settings)
  const untouched = !newcomer && grouped === settings.groupingPresets.length > 0
  if (untouched || grouped === visibleFields.includes('grouping'))
    return { visibleFields, requiredFields }
  if (!grouped)
    return {
      visibleFields: visibleFields.filter((f) => f !== 'grouping'),
      requiredFields: requiredFields.filter((f) => f !== 'grouping'),
    }
  const afterGenre = visibleFields.indexOf('genre') + 1 || visibleFields.length
  return {
    visibleFields: [
      ...visibleFields.slice(0, afterGenre),
      'grouping',
      ...visibleFields.slice(afterGenre),
    ],
    requiredFields,
  }
}

const PLAYLISTS_FIELD_OFFERED = {
  rekordbox: 'rekordboxPlaylistsFieldOffered',
  traktor: 'traktorPlaylistsFieldOffered',
  engine: 'enginePlaylistsFieldOffered',
  serato: 'seratoPlaylistsFieldOffered',
  virtualdj: 'virtualdjPlaylistsFieldOffered',
} as const satisfies Record<LibraryProgram, keyof Settings>

export function programChoicePatch(
  chosen: readonly LibraryProgram[],
  settings: Pick<Settings, 'hiddenSources' | 'visibleFields'>,
  // The programs an answer of no hides: all of them on the first run.
  hideable: readonly LibraryProgram[] = LIBRARY_PROGRAMS,
): Partial<Settings> {
  const unchosen = hideable.filter((p) => !chosen.includes(p))
  const kept = settings.hiddenSources.filter((s) => !chosen.includes(s as LibraryProgram))
  const hidden = unchosen.map((p) => PLAYLIST_FIELDS[p])
  return {
    hiddenSources: [...kept, ...unchosen.filter((p) => !kept.includes(p))],
    visibleFields: settings.visibleFields.filter((f) => !hidden.includes(f)),
    ...Object.fromEntries(unchosen.map((p) => [PLAYLISTS_FIELD_OFFERED[p], true])),
  }
}
