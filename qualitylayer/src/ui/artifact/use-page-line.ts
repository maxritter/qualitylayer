import { type RefObject, useLayoutEffect, useMemo, useRef, useState } from "react"
import { FrameLine, hearFrame } from "../sandbox-line.ts"
import type { ArtifactPlace } from "./ArtifactPageFrame.tsx"

type Tell = (data: Record<string, unknown>) => void

/**
 * The App's line to the page in `frame`. A page that opens, also one that was loaded again, is told the
 * `mode` and the `places` to find as they are then; the page there hears each of them when it changes,
 * and at once what `tellRef` is given to say. The latest `hear` gets what the page says.
 */
export function usePageLine({
  frame,
  mode,
  places,
  tellRef,
  hear,
}: {
  frame: RefObject<HTMLIFrameElement | null>
  mode: object
  places: readonly ArtifactPlace[] | undefined
  tellRef: { current: Tell | null } | undefined
  hear: (said: unknown, frame: HTMLIFrameElement) => void
}): void {
  const locate = useMemo(
    () => (places === undefined ? null : { type: "ql:artifact", kind: "locate", places }),
    [places],
  )
  const now = useRef({ mode, locate, hear })
  now.current = { mode, locate, hear }
  const [line] = useState(
    () =>
      new FrameLine(() => [now.current.mode, now.current.locate].filter((said) => said !== null)),
  )
  // Listening from layout, not a passive effect, so a page that reports before effects flush is still heard.
  useLayoutEffect(
    () =>
      hearFrame(
        () => frame.current,
        (event) => {
          if (!line.take(event) && frame.current) now.current.hear(event.data, frame.current)
        },
      ),
    [frame, line],
  )
  useLayoutEffect(() => line.update(mode), [line, mode])
  useLayoutEffect(() => {
    if (locate !== null) line.update(locate)
  }, [line, locate])
  useLayoutEffect(() => {
    if (!tellRef) return
    tellRef.current = (data) => line.say({ type: "ql:artifact", ...data })
    return () => {
      tellRef.current = null
    }
  }, [tellRef, line])
}
