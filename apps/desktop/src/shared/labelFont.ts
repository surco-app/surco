// How the vinyl label is set. The defaults are the label Vicent gave by good on paper.
export interface LabelFont {
  // A font of the computer, or empty for the one that comes with Surco.
  family: string
  // Points, as in the Niimbot app.
  size: number
  bold: boolean
  // Millimetres between lines, as in the Niimbot app, where −0.7 leaves them tight.
  spacing: number
}

export const TIGHT_SPACING = -0.7

export const DEFAULT_LABEL_FONT: LabelFont = {
  family: '',
  size: 12,
  bold: false,
  spacing: TIGHT_SPACING,
}

export const LABEL_FONT_SIZE = { min: 8, max: 30 }
export const LABEL_FONT_SPACING = { min: -1.5, max: 3 }

const within = (value: unknown, { min, max }: { min: number; max: number }): value is number =>
  typeof value === 'number' && value >= min && value <= max

export function normalizeLabelFont(value: unknown): LabelFont | undefined {
  const { family, size, bold, spacing } = (value ?? {}) as Record<string, unknown>
  if (typeof family !== 'string' || typeof bold !== 'boolean') return undefined
  if (!within(size, LABEL_FONT_SIZE) || !within(spacing, LABEL_FONT_SPACING)) return undefined
  return { family, size, bold, spacing }
}
