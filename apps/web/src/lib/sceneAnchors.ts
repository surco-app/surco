import type { SectionLocation } from './analytics'

export const SCENE_ANCHORS = {
  tag: 'etiquetar',
  quality: 'calidad',
  sync: 'sincronizar',
  player: 'reproductor',
  cues: 'cues',
  review: 'biblioteca',
} as const

export const SECTION_VIEWS: Record<keyof typeof SCENE_ANCHORS, SectionLocation> = {
  quality: 'home-quality',
  tag: 'home-tag',
  cues: 'home-cues',
  sync: 'home-sync',
  player: 'home-player',
  review: 'home-review',
}
