import { useQuery, useQueryClient } from '@tanstack/react-query'
import type React from 'react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { DJ_PROGRAMS, type DjProgram } from '../../../shared/djProgram'
import { DJ_REACH_SETTINGS } from '../../../shared/djSettings'
import { playlistNameRefused } from '../../../shared/playlistNames'
import {
  type SmartList,
  type SmartListCounts,
  type SmartListRules,
  smartPlaylistIds,
  smartPlaylistIdsLeaving,
} from '../../../shared/smartList'
import type { Settings } from '../../../shared/types'
import type { SmartListModalProps } from '../components/SmartListModal'
import type { SourceTree } from '../components/SourceTree'
import { useAppSettings, useSettingsLoaded } from '../lib/settingsContext'
import { useStableCallback } from './useStableCallback'

type TreeSmart = NonNullable<React.ComponentProps<typeof SourceTree>['smart']>

// A new list keeps the program it was asked from, in case the DJ switches tabs before saving.
type Editing = { list: SmartList } | { place: NonNullable<SmartList['placeIn']> }

const SMART_LISTS_KEY = ['smart-lists']

// A store main cannot read counts as no lists: the pickers and the version copy go on as
// before smart lists existed rather than wait for ever.
export const smartListsQuery = {
  queryKey: SMART_LISTS_KEY,
  queryFn: async (): Promise<SmartList[]> => {
    try {
      return await window.api.smartLists.list()
    } catch (error) {
      window.api.logError(`smart lists unread: ${String(error)}`)
      return []
    }
  },
}

const NONE: ReadonlySet<string> = new Set()

const logRefusal = (what: string) => (error: unknown) =>
  window.api.logError(`smart list ${what} refused: ${String(error)}`)

// The playlists Surco's lists own in one program, kept out of every picker that adds tracks;
// undefined until the lists and the settings are read, so a picker can wait rather than offer
// one of them.
export function useSmartPlaylistIds(program: DjProgram | null): ReadonlySet<string> | undefined {
  const { data } = useQuery(smartListsQuery)
  const synced = useSyncedPrograms()
  return useMemo(
    () =>
      data === undefined || synced === undefined
        ? undefined
        : program
          ? smartPlaylistIds(data, program, synced)
          : NONE,
    [data, program, synced],
  )
}

// The programs Surco keeps its smart lists up to date in; undefined until the settings are
// read, when the defaults would say none.
export function useSyncedPrograms(): DjProgram[] | undefined {
  const settings = useAppSettings()
  const loaded = useSettingsLoaded()
  const key = DJ_PROGRAMS.filter((p) => settings[DJ_REACH_SETTINGS[p].sync]).join()
  return useMemo(
    () => (!loaded ? undefined : key === '' ? [] : (key.split(',') as DjProgram[])),
    [key, loaded],
  )
}

const draftOf = (list: SmartList) => ({
  id: list.id,
  name: list.name,
  match: list.match,
  rules: list.rules,
  placeIn: list.placeIn,
})

// Surco's smart lists as the tree of one program shows them, and the rules dialog they open.
export function useSmartTree(
  program: DjProgram | null,
  settings: Settings | null,
): { smart: TreeSmart | undefined; modal: SmartListModalProps | null } {
  const queryClient = useQueryClient()
  const { data: lists } = useQuery(smartListsQuery)
  const syncedPrograms = useStableCallback((): DjProgram[] =>
    DJ_PROGRAMS.filter((p) => settings?.[DJ_REACH_SETTINGS[p].sync] === true),
  )
  // A sync writes playlists into every program, so each tree is read again, not only this one.
  useEffect(
    () =>
      window.api.smartLists.onChanged(() => {
        void queryClient.invalidateQueries({ queryKey: ['source-tree'] })
        // The lists first: the playlist a list took in this very sync is in none read before it.
        void queryClient.invalidateQueries({ queryKey: SMART_LISTS_KEY }).then(() => {
          // Only the lists' own playlists, one of which may be open: a re-read of a playlist the
          // DJ is reordering would send its rows back a step. What a list left in a program that
          // is not synced is such a playlist too.
          const lists = queryClient.getQueryData<SmartList[]>(SMART_LISTS_KEY) ?? []
          const synced = syncedPrograms()
          for (const program of synced) {
            for (const playlistId of smartPlaylistIds(lists, program, synced))
              void queryClient.invalidateQueries({
                queryKey: ['source-playlist', program, playlistId],
              })
          }
        })
      }),
    [queryClient, syncedPrograms],
  )

  const synced = program !== null && settings?.[DJ_REACH_SETTINGS[program].sync] === true
  // A program the lists are not synced to holds what they left there as the DJ's own playlists.
  const byPlaylist = useMemo(() => {
    const map = new Map<string, SmartList>()
    if (!program || !synced) return map
    for (const list of lists ?? []) {
      const link = list.links[program]
      if (link && 'playlistId' in link) map.set(link.playlistId, list)
    }
    return map
  }, [lists, program, synced])

  const [editing, setEditing] = useState<Editing | null>(null)
  const [counts, setCounts] = useState<SmartListCounts>({})
  // Each ask or drop of the counts takes a number; an answer that comes back after a newer
  // one was asked, or after the rules broke, is not shown.
  const asked = useRef(0)
  // The rules the counts on screen belong to, asked again when main has read tracks a count
  // was pending on.
  const counted = useRef<SmartListRules | null>(null)
  const dropCounts = useCallback((): void => {
    asked.current += 1
    counted.current = null
    setCounts({})
  }, [])
  const askCounts = useCallback((rules: SmartListRules): void => {
    asked.current += 1
    counted.current = rules
    const mine = asked.current
    window.api.smartLists
      .preview(rules)
      .then((next) => {
        if (asked.current === mine) setCounts(next)
      })
      .catch(logRefusal('count'))
  }, [])
  useEffect(
    () =>
      window.api.smartLists.onIndexed(() => {
        if (counted.current) askCounts(counted.current)
      }),
    [askCounts],
  )

  const nameRefused = useCallback(
    (name: string): boolean =>
      DJ_PROGRAMS.some(
        (p) =>
          settings?.[DJ_REACH_SETTINGS[p].sync] === true &&
          playlistNameRefused(p, name, window.api.platform),
      ),
    [settings],
  )

  // Kept between renders: the tree is memoised and App renders often.
  const smart = useMemo((): TreeSmart | undefined => {
    if (!program) return undefined
    const open = (next: Editing): void => {
      dropCounts()
      setEditing(next)
    }
    return {
      idsHere: new Set(byPlaylist.keys()),
      staysFor: (to) =>
        smartPlaylistIdsLeaving(
          lists ?? [],
          program,
          to,
          DJ_PROGRAMS.filter((p) => settings?.[DJ_REACH_SETTINGS[p].sync] === true),
        ),
      canCreate: synced,
      onCreate: (parentId) => open({ place: { program, parentId } }),
      onEdit: (playlistId) => {
        const list = byPlaylist.get(playlistId)
        if (list) open({ list })
      },
      onRename: (playlistId, name) => {
        const list = byPlaylist.get(playlistId)
        if (list) window.api.smartLists.save({ ...draftOf(list), name }).catch(logRefusal('rename'))
      },
      onDuplicate: (playlistId) => {
        const list = byPlaylist.get(playlistId)
        if (list) window.api.smartLists.duplicate(list.id).catch(logRefusal('duplicate'))
      },
      onDelete: (playlistId) => {
        const list = byPlaylist.get(playlistId)
        if (list) window.api.smartLists.remove(list.id).catch(logRefusal('delete'))
      },
      nameRefused,
      nameTaken: async (playlistId, name) => {
        const list = byPlaylist.get(playlistId)
        return list
          ? window.api.smartLists.nameTaken({ id: list.id, name, placeIn: list.placeIn })
          : false
      },
    }
  }, [program, byPlaylist, synced, dropCounts, nameRefused, lists, settings])

  const modal: SmartListModalProps | null = editing
    ? {
        initial: 'list' in editing ? editing.list : undefined,
        counts,
        visibleFields: settings?.visibleFields ?? [],
        customFields: settings?.customFields ?? [],
        nameRefused,
        nameTaken: (name) =>
          window.api.smartLists.nameTaken(
            'list' in editing
              ? { id: editing.list.id, name, placeIn: editing.list.placeIn }
              : { name, placeIn: editing.place },
          ),
        onPreview: askCounts,
        onIncomplete: dropCounts,
        onSave: async (draft) => {
          try {
            await window.api.smartLists.save(
              'list' in editing
                ? { ...draftOf(editing.list), ...draft }
                : { ...draft, placeIn: editing.place },
            )
          } catch (error) {
            logRefusal('save')(error)
            throw error
          }
        },
        onClose: () => {
          dropCounts()
          setEditing(null)
        },
      }
    : null

  return { smart, modal }
}
