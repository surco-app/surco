// The disk a path is on, as far as its name tells: a mounted volume on macOS, a drive letter
// or a network share on Windows, and the startup disk for the rest.
export function diskOf(path: string): string {
  return path.match(/^(?:\/Volumes\/[^/]+|[A-Za-z]:|\\\\[^\\]+\\[^\\]+)/)?.[0].toLowerCase() ?? '/'
}
