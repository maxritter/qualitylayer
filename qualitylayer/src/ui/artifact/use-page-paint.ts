import {
  type Dispatch,
  type RefObject,
  type SetStateAction,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react"
import { hearFrame } from "../sandbox-line.ts"
import { type PageTheme, type PageTrouble, readPaint } from "./page-watch.ts"

/** A page says how it looks about two seconds after it loaded; one that says nothing this long is stuck. */
const SILENT_AFTER_MS = 10_000

/** The theme a page shows in: the App's, or another put on until the App's theme or the page changes. */
export function useWornTheme(given: PageTheme | undefined, page: string) {
  const [worn, setWorn] = useState<PageTheme>()
  const [on, setOn] = useState({ given, page })
  if (on.given !== given || on.page !== page) {
    setOn({ given, page })
    setWorn(undefined)
  }
  return [worn ?? given, setWorn] as const
}

/** Whether the framed page shows anything. `attempt` keys the iframe, so `retry` loads the page anew. */
export function usePagePaint({
  frame,
  source,
  onTrouble,
  tries: [attempt, setAttempt],
}: {
  frame: RefObject<HTMLIFrameElement | null>
  source: string
  onTrouble?: ((trouble: PageTrouble | null) => void) | undefined
  /** Another try loads the frame anew. */
  tries: readonly [number, Dispatch<SetStateAction<number>>]
}) {
  const [trouble, setTrouble] = useState<PageTrouble | null>(null)
  const told = useRef(onTrouble)
  told.current = onTrouble
  // biome-ignore lint/correctness/useExhaustiveDependencies: another page or another try starts over
  useLayoutEffect(() => {
    setTrouble(null)
    const silent = setTimeout(() => setTrouble({ silent: true }), SILENT_AFTER_MS)
    const leave = hearFrame(
      () => frame.current,
      ({ data }) => {
        const said = readPaint(data)
        if (said === undefined) return
        clearTimeout(silent)
        // Out of sight a page has no width, so what it says of itself then is about nothing.
        setTrouble(frame.current?.closest("[hidden]") ? null : said)
      },
    )
    return () => {
      clearTimeout(silent)
      leave()
    }
  }, [frame, source, attempt])
  useEffect(() => told.current?.(trouble), [trouble])
  return { attempt, trouble, retry: useCallback(() => setAttempt((n) => n + 1), [setAttempt]) }
}
