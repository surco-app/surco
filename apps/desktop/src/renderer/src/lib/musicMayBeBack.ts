// What a closed Music could not answer (a cover, where a copy lives) is asked again once
// Music may be open. The DJ opening it in its own window brings Surco's window back into
// focus; a conversion opening it leaves Surco in front, so it says so itself.
const MUSIC_MAY_BE_BACK = 'surco:music-may-be-back'

export function musicMayBeBack(): void {
  window.dispatchEvent(new Event(MUSIC_MAY_BE_BACK))
}

export function onMusicMayBeBack(cb: () => void): () => void {
  window.addEventListener('focus', cb)
  window.addEventListener(MUSIC_MAY_BE_BACK, cb)
  return () => {
    window.removeEventListener('focus', cb)
    window.removeEventListener(MUSIC_MAY_BE_BACK, cb)
  }
}
