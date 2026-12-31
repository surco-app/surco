import { useEffect, useState } from 'react'
import { lineDuration } from '../lib/actionLine'

// For a mark with no room for its words: they come up in its tooltip by themselves, once and long
// enough to read, and the mark stays.
export function useRaisedWords(words: string | null): boolean {
  const [raised, setRaised] = useState(false)
  useEffect(() => {
    setRaised(words !== null)
    if (words === null) return
    const down = setTimeout(() => setRaised(false), lineDuration(words))
    return () => clearTimeout(down)
  }, [words])
  return raised
}
