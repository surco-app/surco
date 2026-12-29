import { fileNamePart, formatExtension } from '../../../shared/format'
import type { OutputFormat } from '../../../shared/types'

// Whether an in-place write lands on another path than the file it rewrites: the same folder,
// the name's last part and the format's extension, as resolveOutputTarget builds it. Compared
// composed, since macOS hands paths back decomposed and a typed name is not; Windows paths
// end their folder at a backslash.
export function pathMoves(inputPath: string, outputName: string, format: OutputFormat): boolean {
  const folder = inputPath.slice(
    0,
    Math.max(inputPath.lastIndexOf('/'), inputPath.lastIndexOf('\\')) + 1,
  )
  const target = `${folder}${fileNamePart(outputName)}.${formatExtension(format, inputPath)}`
  return target.normalize('NFC') !== inputPath.normalize('NFC')
}
