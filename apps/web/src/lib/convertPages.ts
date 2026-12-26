export const CONVERT_PAGES = [
  'convert',
  'flacToAiff',
  'wavToAiff',
  'flacToMp3',
  'wavToMp3',
] as const

export type ConvertPage = (typeof CONVERT_PAGES)[number]

export const INPUT_FORMATS = ['WAV', 'FLAC', 'AIFF', 'ALAC', 'MP3', 'M4A', 'AAC', 'OGG', 'OPUS']
export const OUTPUT_FORMATS = ['AIFF', 'WAV', 'FLAC', 'ALAC', 'MP3']

// The guide's captures of each step, taken with the formats the page is about.
export const convertShots = (page: ConvertPage) => ({
  drop: page.startsWith('wav') ? 'importarwav' : 'importar',
  pick: page.endsWith('Mp3') ? 'convertirmp' : 'convertir',
  done: page.endsWith('Mp3') ? 'exportarmp' : 'exportar',
})

export function otherConversions(page: ConvertPage): ConvertPage[] {
  return CONVERT_PAGES.filter((other) => other !== page)
}
