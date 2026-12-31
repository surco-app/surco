import { readSnapshot } from '../hooks/useSettings'
import i18n from './index'
import { resolveLocale } from './locale'

// Every language but English is a file of its own, loaded on demand: the window waits for it
// before drawing anything, or it drew itself in English and changed the width of its buttons a
// moment later. The file is on disk, and one that fails to load leaves English, as before.
export async function applyStartLanguage(): Promise<void> {
  await i18n.changeLanguage(resolveLocale(readSnapshot()?.language ?? 'system'))
}
