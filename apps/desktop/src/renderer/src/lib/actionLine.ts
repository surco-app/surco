import { createContext, useContext } from 'react'

export type LineText = string | { key: string; values?: Record<string, unknown> }

export interface LineAction {
  label: LineText
  run: () => void
}

// What a run left out or could not do, which leads to its rows.
export interface LineCount {
  count: number
  text: LineText
  grade: 'warn' | 'bad'
  run: () => void
  testid: string
}

export interface LineMessage {
  text: LineText
  tone: 'done' | 'plain' | 'warn'
  counts?: LineCount[]
  action?: LineAction
  // It left, by its time, by another message in its place or taken back.
  onGone?: () => void
  testid?: string
}

export interface LineFailure {
  key: string
  text: LineText
  // The technical reason, shown in the menu and copied with the text.
  detail?: string
  action?: LineAction
  // Closing it by hand lets go of what a retry was holding.
  onClose?: () => void
  testid?: string
}

type Identified<T> = T & { id: number }

interface ActionLineState {
  message: Identified<LineMessage> | null
  failures: Identified<LineFailure>[]
  announcements: { id: number; text: LineText }[]
}

export interface ActionLineStore {
  getState(): ActionLineState
  subscribe(fn: () => void): () => void
  // Returns the way to take the message back, which does nothing once another took its place.
  say(message: LineMessage): () => void
  // Its time is up, it was closed or its action was used.
  leave(id: number): void
  fail(failure: LineFailure): void
  settle(key: string): void
  close(key: string): void
  announce(text: LineText): void
}

const EMPTY: ActionLineState = { message: null, failures: [], announcements: [] }

// What is announced has no place of its own to leave from, so only the last ones are kept:
// more than one, because a batch announces several before the next render.
const ANNOUNCEMENTS_KEPT = 5

export function createActionLineStore(): ActionLineStore {
  let state = EMPTY
  let lastId = 0
  const listeners = new Set<() => void>()
  const set = (patch: Partial<ActionLineState>): void => {
    state = { ...state, ...patch }
    for (const listener of listeners) listener()
  }
  const show = (message: Identified<LineMessage> | null): void => {
    const was = state.message
    set({ message })
    was?.onGone?.()
  }
  const leave = (id: number): void => {
    if (state.message?.id === id) show(null)
  }
  const without = (key: string): Identified<LineFailure>[] =>
    state.failures.filter((f) => f.key !== key)
  const settle = (key: string): void => {
    const failures = without(key)
    if (failures.length !== state.failures.length) set({ failures })
  }
  return {
    getState: () => state,
    subscribe: (fn) => {
      listeners.add(fn)
      return () => {
        listeners.delete(fn)
      }
    },
    say: (message) => {
      const id = ++lastId
      show({ ...message, id })
      return () => leave(id)
    },
    leave,
    fail: (failure) => set({ failures: [...without(failure.key), { ...failure, id: ++lastId }] }),
    settle,
    close: (key) => {
      const failure = state.failures.find((f) => f.key === key)
      settle(key)
      failure?.onClose?.()
    },
    announce: (text) =>
      set({
        announcements: [...state.announcements, { id: ++lastId, text }].slice(-ANNOUNCEMENTS_KEPT),
      }),
  }
}

// Outside the provider a failure still goes somewhere: a component that crashed for having no
// line to report to would turn «it was not saved» into a blank app.
const FALLBACK: ActionLineStore = {
  getState: () => EMPTY,
  subscribe: () => () => {},
  say: () => () => {},
  leave: () => {},
  fail: ({ text, detail }) => console.error(typeof text === 'string' ? text : text.key, detail),
  settle: () => {},
  close: () => {},
  announce: () => {},
}

export const ActionLineContext = createContext<ActionLineStore>(FALLBACK)

export function useActionLine(): ActionLineStore {
  return useContext(ActionLineContext)
}

const LONG_TEXT = 60

// All it says, for whoever hears it or reads it whole.
export const wholeText = (
  { text, counts = [] }: { text: LineText; counts?: LineCount[] },
  read: (text: LineText) => string,
): string => [text, ...counts.map((c) => c.text)].map(read).join(' · ')

export function lineDuration(text: string): number {
  return text.length > LONG_TEXT ? 8000 : 6000
}
