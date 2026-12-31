import { useEffect, useState } from 'react'
import { detectOS, type OS } from './os'

// Resolved after mount and never in the first render: that one has to match the prerendered
// HTML, which cannot name a platform, or React discards the whole page and builds it again.
export function useOS(): OS {
  const [os, setOs] = useState<OS>('unknown')
  useEffect(() => {
    setOs(detectOS())
  }, [])
  return os
}
