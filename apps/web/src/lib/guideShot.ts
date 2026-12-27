import SIZES from './guideShots.json'

// The guide's screenshots are each cropped to what they explain, so every page that shows one
// asks here for the size to reserve.
export function guideShot(file: string) {
  const [width, height] = (SIZES as Record<string, number[]>)[file]
  return { src: `/guide/${file}`, width, height }
}
