import type React from 'react'
import { createContext, useContext } from 'react'
import { InfoTip } from '../InfoTip'
import { CheckboxRow } from './CheckboxRow'

// The shared building blocks every settings tab draws from, so the panels read as one
// system instead of each tab hand-rolling its own label/hint/eyebrow and its own margins.
// Kept as thin wrappers (not just class strings) so a tab that needs a different element or
// extra layout classes still composes through the same source of truth.
//
// The spacing scale, applied through these so no tab re-invents it:
//   label → control → hint : 8px  (the SettingsField stack's gap)
//   between options in a group: 16px (SettingsGroup gap)
//   between sections: a hairline with 24px above / 20px below (SettingsSection)
//
// One heading voice, the editor's section title: a named section's name, a tab's opening
// subhead and a top-level field's label all wear HEADING. A field inside a named section
// steps down to a small dim label, so "Discogs" and "Discogs token" never read as peers.
const HEADING = 'text-section font-semibold text-fg-muted'
const NESTED_LABEL = 'text-xs font-medium text-fg-dim'
// Every secondary action in Settings, in the decks' flat language: a word in the accent with
// no box, its hover and its press saying it is a button. The negative inline margin cancels
// the hover's padding so the word lines up with the label above it.
export const SETTINGS_ACTION =
  'press -mx-2 rounded-md px-2 py-1 text-sm text-[var(--color-accent)] enabled:hover:bg-[var(--color-hover)] disabled:cursor-not-allowed disabled:opacity-40'
// The same action when it is an icon on its own, beside a field.
export const SETTINGS_ICON_ACTION =
  'press flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-fg-muted enabled:hover:bg-[var(--color-hover)] enabled:hover:text-fg disabled:cursor-not-allowed disabled:opacity-40'
const InNamedSection = createContext(false)
const HintsVisible = createContext(true)
export const SettingsHintsVisible = HintsVisible.Provider

// Opens a group WITHIN a tab (Search's "Search sources"), in the same heading voice as a
// named section.
export function SettingsEyebrow({
  children,
  className = '',
}: {
  children: React.ReactNode
  className?: string
}): React.JSX.Element {
  return <p className={`${HEADING} ${className}`}>{children}</p>
}

// The name of a single control. Rendered as a <label> when it labels a specific input
// (pass htmlFor), or a plain caption otherwise.
export function SettingsLabel({
  children,
  htmlFor,
  className = '',
  searchId,
}: {
  children: React.ReactNode
  htmlFor?: string
  className?: string
  searchId?: string
}): React.JSX.Element {
  const nested = useContext(InNamedSection)
  const cls = `block ${nested ? NESTED_LABEL : HEADING} ${className}`
  return htmlFor ? (
    <label htmlFor={htmlFor} className={cls} data-search-id={searchId} data-nested={nested}>
      {children}
    </label>
  ) : (
    <p className={cls} data-search-id={searchId} data-nested={nested}>
      {children}
    </p>
  )
}

// The explanatory line under a control — the "why", one shade back from the label.
export function SettingsHint({
  children,
  className = '',
  'data-testid': testid,
  always = false,
}: {
  children: React.ReactNode
  className?: string
  'data-testid'?: string
  always?: boolean
}): React.JSX.Element {
  const visible = useContext(HintsVisible)
  if (!visible && !always)
    return (
      <div
        data-testid={testid ? `${testid}-space` : undefined}
        aria-hidden="true"
        className={className}
      />
    )
  return (
    <p data-testid={testid} className={`text-xs leading-relaxed text-fg-dim ${className}`}>
      {children}
    </p>
  )
}

// A section of a tab: an optional eyebrow, then its body, set off from the section before it
// by a hairline with consistent breathing room. `first` drops the divider and top margin for
// the section that opens a tab. This replaces the per-tab `mt-5 border-t pt-5` scattered as
// utilities so every tab breaks between sections at the same rhythm.
export function SettingsSection({
  eyebrow,
  first = false,
  children,
  searchId,
}: {
  eyebrow?: React.ReactNode
  first?: boolean
  children: React.ReactNode
  searchId?: string
}): React.JSX.Element {
  // Reported with a screenshot of the Output tab: "the Traktor and the rekordbox section
  // are practically indistinguishable", when the only separation was a 10px dim label over
  // a 1px rule. A box per named section fixed it, but only Search and Output had any, so
  // the tabs spoke two ways. A named section is now an editor section: a real heading at
  // the editor's title size with the same rule above it every section gets.
  return (
    <section
      data-testid="settings-section"
      data-search-id={searchId}
      data-ruled={!first}
      className={first ? '' : 'mt-6 border-t border-[var(--color-line)] pt-5'}
    >
      {eyebrow && <h3 className={`mb-3 ${HEADING}`}>{eyebrow}</h3>}
      <InNamedSection.Provider value={!!eyebrow}>{children}</InNamedSection.Provider>
    </section>
  )
}

// A label/control/hint stack at the fixed 8px rhythm. Pass the control as children; the
// label and hint bracket it. Keeps every input in the panel spaced identically instead of
// each site choosing its own mb-1.5 / mt-1.5.
export function SettingsField({
  label,
  htmlFor,
  hint,
  hintAlways,
  info,
  children,
  searchId,
}: {
  label?: string
  htmlFor?: string
  hint?: React.ReactNode
  hintAlways?: boolean
  info?: string
  children: React.ReactNode
  searchId?: string
}): React.JSX.Element {
  return (
    <div className="flex flex-col gap-2" data-search-id={searchId}>
      {label && !info && <SettingsLabel htmlFor={htmlFor}>{label}</SettingsLabel>}
      {label && info && (
        <div className="flex items-center gap-1.5">
          <SettingsLabel htmlFor={htmlFor}>{label}</SettingsLabel>
          <InfoTip label={info} testid={`settings-info-${searchId}`} />
        </div>
      )}
      {children}
      {hint && <SettingsHint always={hintAlways}>{hint}</SettingsHint>}
    </div>
  )
}

// A vertical list of related options (checkboxes or radios) with uniform 16px gaps, so a
// group of toggles never runs together the way a bare stack of <label>s did.
export function SettingsGroup({
  children,
  className = '',
}: {
  children: React.ReactNode
  className?: string
}): React.JSX.Element {
  return <div className={`flex flex-col gap-4 ${className}`}>{children}</div>
}

// One checkbox setting plus its explanatory hint, indented under the label so the hint
// lines up with the label text rather than the checkbox. The unit a SettingsGroup repeats.
export function SettingsCheckboxField({
  testid,
  checked,
  onChange,
  label,
  hint,
  hintAlways,
  info,
  disabled = false,
  searchId,
  action,
}: {
  testid: string
  checked: boolean
  onChange: (checked: boolean) => void
  label: string
  hint?: React.ReactNode
  hintAlways?: boolean
  info?: string
  disabled?: boolean
  searchId?: string
  action?: React.ReactNode
}): React.JSX.Element {
  const row = (
    <CheckboxRow
      testid={testid}
      checked={checked}
      onChange={onChange}
      label={label}
      disabled={disabled}
    />
  )
  return (
    <div data-search-id={searchId}>
      {info || action ? (
        <div className="flex items-center gap-1.5">
          {row}
          {info && <InfoTip label={info} testid={`settings-info-${searchId}`} />}
          {action}
        </div>
      ) : (
        row
      )}
      {/* The hint follows the row's dimmed/enabled state so a disabled option greys out as
          one unit; CheckboxRow already dims its own row, so only the hint needs it here. */}
      {hint && (
        <SettingsHint className={`mt-1.5 pl-7 ${disabled ? 'opacity-50' : ''}`} always={hintAlways}>
          {hint}
        </SettingsHint>
      )}
    </div>
  )
}
