import { useCallback, useEffect, useRef, useState } from "react"
import { sameCanvas } from "../../../core/artifact/canvas-assignment.ts"
import type { CanvasAddress, CanvasPoint } from "../../../core/artifact/canvas-assignment-types.ts"

export function useCanvasFollow({
  address,
  point,
  recipient,
  select,
}: {
  address: CanvasAddress
  point?: CanvasPoint
  recipient?: string
  select(frame: string, element?: string): void
}) {
  const [following, setFollowing] = useState(false)
  const latest = useRef(point)
  const selectCurrent = useRef(select)
  const handled = useRef<CanvasPoint | undefined>(undefined)
  latest.current = point
  selectCurrent.current = select
  const enabled = useRef(false)
  const cancel = useCallback(() => {
    enabled.current = false
    setFollowing(false)
  }, [])
  const start = useCallback(() => {
    handled.current = latest.current
    enabled.current = true
    setFollowing(true)
  }, [])
  const { scope, owner, file } = address
  const activeAddress = useRef(address)
  const activeRecipient = useRef(recipient)
  useEffect(() => {
    const next = { scope, owner, file }
    if (!sameCanvas(activeAddress.current, next) || activeRecipient.current !== recipient) cancel()
    activeAddress.current = next
    activeRecipient.current = recipient
  }, [scope, owner, file, recipient, cancel])
  useEffect(() => {
    if (!following) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") cancel()
    }
    window.addEventListener("keydown", onKey, true)
    return () => window.removeEventListener("keydown", onKey, true)
  }, [following, cancel])
  useEffect(() => {
    if (!following || !enabled.current || !point || !sameCanvas(point, { scope, owner, file }))
      return
    const last = handled.current
    if (last && last.generation === point.generation && last.sequence >= point.sequence) return
    handled.current = point
    selectCurrent.current(point.frame, point.element)
  }, [following, point, scope, owner, file])
  return { following, start, cancel }
}
