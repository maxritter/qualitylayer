// A layer drawn over the page takes the focus when it opens and gives it back to what opened it when it
// closes. The returned ref goes on the layer, which has `tabIndex={-1}`.

import { type RefObject, useEffect, useRef } from "react"

export function useFocusLayer<T extends HTMLElement>(): RefObject<T | null> {
  const layer = useRef<T>(null)
  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
    layer.current?.focus()
    // The page under the layer stays where it was, also when a frame as long as the page opened it.
    return () => opener?.focus({ preventScroll: true })
  }, [])
  return layer
}
