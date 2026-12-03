import { useState } from 'react'
import { lastInputWasKeyboard } from '../lib/inputModality'

// Whether the last change of `value` came straight from a key, read in the render that sees
// the change. A surface that opens, folds or grows on that change skips its motion then: a
// keystroke expects its answer on the next frame. Keys pressed later, with the value
// unchanged, leave the answer as it was.
export function useKeyedChange<T>(value: T): boolean {
  const [seen, setSeen] = useState(value)
  const [keyed, setKeyed] = useState(false)
  if (!Object.is(seen, value)) {
    setSeen(value)
    setKeyed(lastInputWasKeyboard())
  }
  return keyed
}
