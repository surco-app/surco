// The length of the file that plays, to tell a program's analysis of another audio. The wave
// Surco drew was decoded from the file, so its length is the file's; a file replaced in place
// has none under its new key, and its header says it instead.
export async function fileLengthMs(
  file: string,
  {
    peek,
    probe,
  }: {
    peek: (file: string) => Promise<number | null>
    probe: (file: string) => Promise<number | null>
  },
): Promise<number | null> {
  const sec = (await peek(file).catch(() => null)) ?? (await probe(file).catch(() => null))
  return sec ? sec * 1000 : null
}
