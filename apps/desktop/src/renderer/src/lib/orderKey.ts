// Two 32-bit hashes with their own multipliers and a final mix each, read straight off the
// ids: two orders of one playlist sharing a key would hold the old order on screen, and
// joining a big playlist's ids first would build half a megabyte of text on every read.
const mix32 = (h: number): number => {
  let x = Math.imul(h ^ (h >>> 16), 0x85ebca6b)
  x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35)
  return (x ^ (x >>> 16)) >>> 0
}
export const orderKeyOf = (ids: readonly string[]): string => {
  let a = 2166136261
  let b = 0x9e3779b9
  for (const id of ids) {
    for (let i = 0; i < id.length; i++) {
      const c = id.charCodeAt(i)
      a = Math.imul(a ^ c, 16777619)
      b = Math.imul(b ^ c, 0x5bd1e995) + 0x7f4a7c15
    }
    a = Math.imul(a ^ 10, 16777619)
    b = Math.imul(b ^ 10, 0x5bd1e995) + 0x7f4a7c15
  }
  return `${ids.length}:${mix32(a).toString(36)}:${mix32(b).toString(36)}`
}
