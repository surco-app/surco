import type { Language } from '../i18n'

// What changes from one state of the app to the next: [file, x, y, width, height]. Each
// language's words take their own width, so each recording has its own boxes.
export type Step = [file: string, x: number, y: number, width: number, height: number]

// biome-ignore format: a table of measurements, one state per line
const es: Step[][] = [
  [['1-1', 252, 323, 1107, 2325], ['1-2', 1431, 203, 1017, 1303], ['1-3', 2583, 360, 1626, 2115]],
  [['2-2', 1461, 402, 875, 2280]],
  [['3-2', 1431, 402, 1017, 2280], ['3-3', 2583, 782, 1626, 1693]],
  [['4-1', 1036, 1881, 18, 18], ['4-2', 1431, 450, 1017, 2232], ['4-3', 2583, 354, 1632, 1047]],
  [['5-3', 2583, 360, 1626, 824]],
  [['6-3', 3376, 354, 839, 114]],
  [['7-1', 270, 431, 1059, 1814], ['7-3', 2571, 2520, 1677, 120]],
  [['8-0', 762, 49, 2655, 44], ['8-1', 110, 222, 1217, 2439], ['8-2', 1548, 555, 1, 1], ['8-3', 2571, 2520, 1677, 120]],
  [['9-0', 762, 53, 44, 34], ['9-1', 345, 516, 984, 2145], ['9-3', 2571, 2520, 1677, 120]],
  [['10-0', 762, 53, 2655, 34], ['10-1', 110, 222, 1219, 2180], ['10-2', 1548, 555, 1, 1], ['10-3', 2499, 360, 1821, 2280]],
]

export const SCROLL_STEPS: Partial<Record<Language, Step[][]>> = { es }
