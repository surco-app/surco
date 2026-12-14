// Cleans a generated output name that may carry "/" separators (subfolders the file-name
// template asks for). Each segment is sanitized of filesystem-illegal characters on its
// own so the slashes survive as directory boundaries, and a segment a blank field left
// empty is dropped so no stray "" directory is created. "/" is the cross-platform
// separator here; join() turns it into the OS one when the path is built.
// index.ts's sanitizeFilename is the flat-name sibling (cover .jpg export), where "/"
// is an illegal character, not a separator — the divergence is deliberate.
//
// A "." or ".." segment is dropped too, same as an empty one: the name is built from
// a template filled with tag values (artist, album…), which can come from Discogs
// metadata or a hand-edited field — untrusted text that reaches resolveOutputTarget's
// join(outputDir, name). Left in, ".." would let a crafted tag walk the write target
// out of outputDir entirely.
//
// Windows' rules apply on every platform, since libraries live on NAS shares both systems
// open: no control characters, no folder ending in a dot or space (Windows drops them, so
// the name written is not the name asked for; the file name keeps its dot, since the
// extension follows it), no device name (CON, NUL, COM1…, with or without
// an extension). A segment is capped at SEGMENT_MAX_BYTES, measured decomposed as macOS
// writes it, so the conversion's temp (a dot, ".tmp-xxxxxxxx" and the extension added)
// and a " (n)" bump still fit in the 255 bytes a name can hold.
const SEGMENT_MAX_BYTES = 230
const WINDOWS_DEVICE = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?=\.|$)/i

// TextEncoder, not Buffer: the renderer runs this too, to judge whether a file already
// carries the name a run would give it, and has no Buffer.
const BYTES = new TextEncoder()

// Almost every name fits, and the renderer asks this of each track in a selection of
// thousands on every change, so a name that fits is measured once, not per character.
function capBytes(segment: string): string {
  if (BYTES.encode(segment.normalize('NFD')).length <= SEGMENT_MAX_BYTES) return segment
  let out = ''
  for (const ch of segment) {
    if (BYTES.encode((out + ch).normalize('NFD')).length > SEGMENT_MAX_BYTES) break
    out += ch
  }
  return out
}

const baseRules = (segment: string): string =>
  segment
    .replace(/[\\:*?"<>|]/g, '-')
    .replace(/\s+/g, ' ')
    .trim()

// `current` is the name the file has now, without its extension, given only when the
// write lands in the file's own folder. Asked for again (an update that keeps the name),
// it is a name already on this disk, so it is kept as it is: the rules renamed "Aux.wav"
// to "Aux_.wav", "Where's Your Head At?" to "Where's Your Head At-" or cut a long name
// short, and the original went to the backups with every library path still pointing at it.
//
// `source` is the name of the file being converted. A file name made only of dots ("...")
// has nothing left once its leading dots go, and dropped, the folder above it became the
// file name or the file was written as a hidden ".aiff"; the source's own name stands in.
export function sanitizeOutputName(name: string, current?: string, source?: string): string {
  if (current !== undefined && name.normalize('NFC') === current.normalize('NFC')) return name
  const segments = name.split('/')
  return segments
    .map((segment, i) => {
      const last = i === segments.length - 1
      const cleaned = capBytes(
        [...baseRules(segment)].map((ch) => (ch.charCodeAt(0) < 0x20 ? '-' : ch)).join(''),
      ).replace(last ? / +$/ : /[. ]+$/, '')
      const visible = cleaned.replace(/^[. ]+/, '')
      return (last && cleaned && !visible && source ? source : visible).replace(
        WINDOWS_DEVICE,
        '$1_',
      )
    })
    .filter((segment) => segment && segment !== '.' && segment !== '..')
    .join('/')
}
