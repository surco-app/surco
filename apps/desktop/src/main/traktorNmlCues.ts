import { nearestHotCueColor } from '../shared/rekordboxCueColors'

const HEX_COLOR = /^#[0-9a-fA-F]{6}$/

export function rekordboxColorOf(color: string | null): number | null {
  if (color === null || !HEX_COLOR.test(color)) return null
  return nearestHotCueColor((0xff000000 | Number.parseInt(color.slice(1), 16)) >>> 0)
}
