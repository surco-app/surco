import type { DjProgram } from './djProgram'
import type { CollectionTrack } from './types'

export const LOST_FILES_LIST = 'lostFiles:list'
export const LOST_FILES_LIST_IDLE = 'lostFiles:listIdle'
export const LOST_FILES_SEARCH = 'lostFiles:search'
export const LOST_FILES_SEARCH_BEFORE = 'lostFiles:searchBefore'
export const LOST_FILES_CHOOSE = 'lostFiles:choose'
export const LOST_FILES_REPAIR = 'lostFiles:repair'
export const LOST_FILES_REMOVE = 'lostFiles:remove'

export interface LostTrack
  extends Pick<CollectionTrack, 'contentId' | 'title' | 'artist' | 'durationSec'> {
  path: string
  // Its new file is already found and waits in the queue for the program to close.
  waiting?: true
}

export interface LostFiles {
  tracks: LostTrack[]
  // Tracks on a drive that is not there: their files are not lost, only out of reach.
  away: number
  // Surco reads this library but has nowhere to write: a Traktor it found by itself, with no
  // collection chosen in Settings.
  readOnly?: true
  // Surco can take a track out of this library and may write to it.
  removable?: true
}

// several: more than one file could be the track's. different: the file with its name is
// another recording, or nothing says it is the same one. used: another track of the library
// already plays that file. unread: the file the DJ picked is no audio Surco can read.
export type LostMatch =
  // otherLengthSec: how long a picked file is, when it is not as long as the track.
  | { state: 'found'; path: string; otherLengthSec?: number }
  | { state: 'several' | 'different' | 'used' | 'none' | 'unread' }

export interface LostSearch {
  folder: string
  matches: Record<string, LostMatch>
  // A folder inside that could not be read. Nothing is matched then: another copy of a file
  // could be in it.
  unread?: string
}

export type LostRepair = 'repaired' | 'waiting' | 'failed'

export interface LostFilesApi {
  list: (program: DjProgram) => Promise<LostFiles>
  // The same, read only while the DJ is away: it can take as long as they keep working.
  listIdle: (program: DjProgram) => Promise<LostFiles>
  // Looks in the folders those tracks had their files in, and forgets what was found before.
  searchBefore: (program: DjProgram, ids: string[]) => Promise<Omit<LostSearch, 'folder'>>
  // Asks for a folder and looks in it for those tracks; null when none was picked. What was
  // found for the others stays.
  search: (program: DjProgram, ids: string[]) => Promise<LostSearch | null>
  // Asks for the file of one track, whatever its name; null when none was picked.
  choose: (program: DjProgram, id: string) => Promise<LostMatch | null>
  repair: (program: DjProgram, ids: string[]) => Promise<Record<string, LostRepair>>
  // Takes them out of the library for good and answers with the ones that left.
  remove: (program: DjProgram, ids: string[]) => Promise<string[]>
}
