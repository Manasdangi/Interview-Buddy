import { useCallback, useState } from 'react'

const storageKey = 'ib-system-design-revised'

function read() {
  try {
    return new Set<string>(JSON.parse(window.localStorage.getItem(storageKey) ?? '[]'))
  } catch {
    return new Set<string>()
  }
}

/** Which questions the candidate has marked as revised, remembered in this browser. */
export function useRevised() {
  const [revised, setRevised] = useState(read)
  const toggle = useCallback((id: string) => {
    setRevised((previous) => {
      const next = new Set(previous)
      if (!next.delete(id)) next.add(id)
      try {
        window.localStorage.setItem(storageKey, JSON.stringify([...next]))
      } catch {
        // Storage unavailable: the mark lasts for this visit.
      }
      return next
    })
  }, [])
  return { revised, toggle }
}
