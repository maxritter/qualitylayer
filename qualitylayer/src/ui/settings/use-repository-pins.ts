// The repositories' saved factory pins, with the ones this page saved since.

import { useRef, useState } from "react"

export type Pins = Record<string, string>

/**
 * The saved pins with the ones this page saved since, until the App's settings catch up: a page
 * whose parent does not reread the settings still shows what it saved.
 */
export function usePins(saved: Pins) {
  const key = JSON.stringify(saved)
  const keyRef = useRef(key)
  keyRef.current = key
  const [local, setLocal] = useState<{ base: string; patch: Record<string, string | null> }>({
    base: key,
    patch: {},
  })
  const patch = local.base === key ? local.patch : {}
  const pins: Pins = { ...saved }
  for (const [id, value] of Object.entries(patch)) {
    if (value === null) delete pins[id]
    else pins[id] = value
  }
  const apply = (id: string, value: string | null) =>
    setLocal((current) => ({
      base: keyRef.current,
      patch: { ...(current.base === keyRef.current ? current.patch : {}), [id]: value },
    }))
  return { pins, apply }
}
