// The length of the file that plays, to tell a program's analysis of another audio. The wave
// Surco drew was decoded from the file, so its length is the file's; a file replaced in place
// has none under its new key, and its header says it instead. «Rejilla mal» asks this of every
// track in the list, so a header is read in the analyses' queue, once per file as it is.
export function createFileLength({
  peek,
  header,
  limit,
  mtimeOf,
}: {
  peek: (file: string) => Promise<number | null>
  header: (file: string) => Promise<number | null>
  limit: <T>(task: () => Promise<T>) => Promise<T>
  mtimeOf: (file: string) => Promise<number>
}): (file: string) => Promise<number | null> {
  const headers = new Map<string, Promise<number | null>>()
  const headerOnce = async (file: string): Promise<number | null> => {
    const key = `${file}\0${await mtimeOf(file)}`
    let read = headers.get(key)
    if (!read) {
      read = limit(() => header(file)).catch(() => null)
      headers.set(key, read)
    }
    return read
  }
  return async (file) => {
    const sec = (await peek(file).catch(() => null)) ?? (await headerOnce(file).catch(() => null))
    return sec ? sec * 1000 : null
  }
}
