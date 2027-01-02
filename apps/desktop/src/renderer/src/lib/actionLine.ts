import { createContext, useContext } from 'react'
import type { ActivityParams } from '../../../shared/types'

export type LineText = string | { key: string; values?: ActivityParams }

export interface LineAction {
  label: LineText
  // Drawn in place of its word where the counts of a run leave no room for it.
  icon?: 'undo'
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
  // Its action is the only way back: ⌘Z skips it.
  onlyWayBack?: boolean
  // What it offers is good until it is taken back: whatever is said over it only covers it, and it
  // waits for the line behind the warnings.
  returns?: boolean
  // It left for good, by its time, by another message in its place or taken back.
  onGone?: () => void
  testid?: string
}

// What failed, in a few words, and why in a few more.
export interface FailureTold {
  text: LineText
  why?: LineText
  // What the system said, shown in the menu and copied with the text.
  detail?: string
  // What its action opens, which the menu does not draw and Copy and Activity take along.
  whole?: string
}

export interface LineFailure extends FailureTold {
  key: string
  action?: LineAction
  // Closing it by hand lets go of what a retry was holding.
  onClose?: () => void
  testid?: string
}

type Identified<T> = T & { id: number }

interface ActionLineState {
  // heard keeps the counts it arrived with, as a lower number is not read aloud again.
  message: (Identified<LineMessage> & { heard?: LineCount[] }) | null
  // What takes the line when it is free: warnings, and then the one that returns.
  waiting: Identified<LineMessage>[]
  failures: Identified<LineFailure>[]
  announcements: { id: number; text: LineText }[]
}

export interface ActionLineStore {
  getState(): ActionLineState
  subscribe(fn: () => void): () => void
  // Returns the way to take the message back, which does nothing once another took its place.
  say(message: LineMessage): () => void
  // For a result that comes with nothing done in Surco. It never takes the line from a message
  // that is the only way back nor from a warning that stands there: it is read aloud, and if it is
  // a warning it waits for the line, in the order they came.
  arrive(message: LineMessage): () => void
  // Some of its rows are no longer so. With none left the count goes, as it would lead nowhere.
  recount(testid: string, count: number, text: LineText): void
  // Its time is up, it was closed or its action was used.
  leave(id: number): void
  // `told` for one only brought up to date: Activity has its row already.
  fail(failure: LineFailure & { told?: true }): void
  // What failed and is drawn in its own place: only Activity gets it from here.
  record(failure: FailureTold): void
  settle(key: string): void
  close(key: string): void
  announce(text: LineText): void
}

const EMPTY: ActionLineState = { message: null, waiting: [], failures: [], announcements: [] }

// What is announced has no place of its own to leave from, so only the last ones are kept:
// more than one, because a batch announces several before the next render.
const ANNOUNCEMENTS_KEPT = 5

const inOrder = (waiting: Identified<LineMessage>[]): Identified<LineMessage>[] => [
  ...waiting.filter((message) => !message.returns),
  ...waiting.filter((message) => message.returns),
]

// Every failure goes through `onFailure` once each time it happens, which is how Activity keeps it
// after the line lets it go.
export function createActionLineStore(
  onFailure: (failure: FailureTold) => void = () => {},
): ActionLineStore {
  let state = EMPTY
  let lastId = 0
  const listeners = new Set<() => void>()
  const set = (patch: Partial<ActionLineState>): void => {
    state = { ...state, ...patch }
    for (const listener of listeners) listener()
  }
  // On the line after waiting for it. What is said over one only covers it. By its id, as a
  // message that loses one of its counts is still the same one.
  let waited: number | null = null
  const show = (message: Identified<LineMessage> | null): void => {
    const was = state.message
    const covered = message !== null && was !== null && (was.id === waited || was.returns === true)
    const waiting = covered ? inOrder([was, ...state.waiting]) : state.waiting
    const next = message ?? waiting[0] ?? null
    waited = message ? null : (next?.id ?? null)
    set({ message: next, waiting: message ? waiting : waiting.slice(1) })
    if (!covered) was?.onGone?.()
  }
  const leave = (id: number): void => {
    if (state.message?.id === id) {
      show(null)
      return
    }
    const held = state.waiting.find((message) => message.id === id)
    if (!held) return
    set({ waiting: state.waiting.filter((message) => message !== held) })
    held.onGone?.()
  }
  const say = (message: LineMessage): (() => void) => {
    const id = ++lastId
    show({ ...message, id })
    return () => leave(id)
  }
  const announce = (text: LineText): void =>
    set({
      announcements: [...state.announcements, { id: ++lastId, text }].slice(-ANNOUNCEMENTS_KEPT),
    })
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
    say,
    arrive: (message) => {
      const on = state.message
      const standing = on?.tone === 'warn' && !on.action
      const queued = message.tone === 'warn' && state.waiting.some((held) => !held.returns)
      const free = message.returns ? !on : !on?.onlyWayBack && !standing && !queued
      if (free) return say(message)
      if (message.tone !== 'warn' && !message.returns) {
        announce(message.text)
        return () => {}
      }
      const id = ++lastId
      set({ waiting: inOrder([...state.waiting, { ...message, id }]) })
      return () => leave(id)
    },
    recount: (testid, count, text) => {
      const { message } = state
      const was = message?.counts?.find((c) => c.testid === testid)
      if (!message || !was || was.count === count) return
      const counts = message.counts
        ?.map((c) => (c === was ? { ...c, count, text } : c))
        .filter((c) => c.count > 0)
      set({
        message: {
          ...message,
          counts: counts?.length ? counts : undefined,
          heard: message.heard ?? message.counts,
        },
      })
    },
    leave,
    fail: ({ told, ...failure }) => {
      set({ failures: [...without(failure.key), { ...failure, id: ++lastId }] })
      const { text, why, detail, whole } = failure
      if (!told)
        onFailure({
          text,
          ...(why && { why }),
          ...(detail && { detail }),
          ...(whole && { whole }),
        })
    },
    record: onFailure,
    settle,
    close: (key) => {
      const failure = state.failures.find((f) => f.key === key)
      settle(key)
      failure?.onClose?.()
    },
    announce,
  }
}

// Outside the provider a failure still goes somewhere: a component that crashed for having no
// line to report to would turn «it was not saved» into a blank app.
const FALLBACK: ActionLineStore = {
  getState: () => EMPTY,
  subscribe: () => () => {},
  say: () => () => {},
  arrive: () => () => {},
  recount: () => {},
  leave: () => {},
  fail: ({ text, detail }) => console.error(typeof text === 'string' ? text : text.key, detail),
  record: () => {},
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
  { text, why, counts = [] }: { text: LineText; why?: LineText; counts?: LineCount[] },
  read: (text: LineText) => string,
): string => [text, ...(why ? [why] : []), ...counts.map((c) => c.text)].map(read).join(' · ')

export function lineDuration(text: string): number {
  return text.length > LONG_TEXT ? 8000 : 6000
}
