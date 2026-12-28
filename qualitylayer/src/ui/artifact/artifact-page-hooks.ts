import {
  type RefObject,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react"
import { type ArtifactLayout, CANVAS_PAD } from "./ArtifactPageFrame.tsx"

export function artifactSectionTargets(layout: ArtifactLayout, section: string) {
  const exact = layout.parts.filter((part) => part.id === section)
  return exact.length ? exact : layout.parts.filter((part) => part.label === section)
}

function watchAppTheme(changed: () => void) {
  if (typeof MutationObserver === "undefined") return () => {}
  const watcher = new MutationObserver(changed)
  watcher.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] })
  return () => watcher.disconnect()
}
const readAppTheme = () =>
  document.documentElement.classList.contains("dark") ? ("dark" as const) : ("light" as const)

/** The theme an artifact shows in: the App's, also when the App applies it later, until one is picked. */
export function useArtifactTheme() {
  const app = useSyncExternalStore(watchAppTheme, readAppTheme, () => "light" as const)
  const [picked, pick] = useState<"light" | "dark" | null>(null)
  const theme = picked ?? app
  return [theme, pick, theme !== app] as const
}

/** How wide the canvas is that the page may fill. */
export function useCanvasRoom({
  canvas,
  overview,
  inCanvas,
  fullScreen,
}: {
  canvas: RefObject<HTMLElement | null>
  overview: boolean
  /** The design canvas took the page's place: its element is gone until Focus draws a new one. */
  inCanvas: boolean
  fullScreen: boolean
}): number {
  const [room, setRoom] = useState(0)
  // biome-ignore lint/correctness/useExhaustiveDependencies: full screen moves the canvas
  useLayoutEffect(() => {
    const el = inCanvas || overview ? null : canvas.current
    if (el === null) return
    const measure = () => setRoom(el.clientWidth)
    measure()
    if (typeof ResizeObserver === "undefined") return
    const watcher = new ResizeObserver(measure)
    watcher.observe(el)
    return () => watcher.disconnect()
  }, [canvas, overview, inCanvas, fullScreen])
  return room
}

export function useScaleScrollSync(
  canvas: RefObject<HTMLElement | null>,
  fragment: RefObject<{ x: number; y: number } | null>,
  zoom: "fit" | number,
  scale: number,
) {
  const place = useRef({ scale, top: 0, left: 0, moved: false })
  if (place.current.scale !== scale) {
    const el = canvas.current
    place.current = {
      scale,
      top: el ? Math.max(0, el.scrollTop - CANVAS_PAD) / place.current.scale : 0,
      left: el ? Math.max(0, el.scrollLeft - CANVAS_PAD) / place.current.scale : 0,
      moved: true,
    }
  }
  useLayoutEffect(() => {
    const el = canvas.current
    const at = place.current
    if (!at.moved) return
    at.moved = false
    if (!el) return
    if (zoom === "fit" && fragment.current !== null) {
      el.scrollTo?.({ left: fragment.current.x * scale, top: fragment.current.y * scale })
      return
    }
    if (at.top > 0) el.scrollTop = at.top * at.scale + CANVAS_PAD
    if (at.left > 0) el.scrollLeft = at.left * at.scale + CANVAS_PAD
  })
}

export function useFocusedSectionJump(args: {
  canvas: RefObject<HTMLElement | null>
  fragment: RefObject<{ x: number; y: number } | null>
  artifactFile: string | null
  currentFile: string | undefined
  focusedSection: string | undefined
  layout: ArtifactLayout | null
  pageHtml: string | null
  scale: number
}): string | null {
  const { canvas, fragment, artifactFile, currentFile, focusedSection, layout, pageHtml, scale } =
    args
  const jumpedSection = useRef<string | null>(null)
  const sectionKey = `${artifactFile}:${currentFile ?? ""}:${focusedSection ?? ""}`
  const sectionTargets =
    focusedSection !== undefined && layout ? artifactSectionTargets(layout, focusedSection) : []
  const sectionProblem =
    focusedSection !== undefined && layout !== null && sectionTargets.length !== 1
      ? sectionTargets.length > 1
        ? `More than one section matches “${focusedSection}”. Ask the agent for an exact section id.`
        : `Section “${focusedSection}” is not in this page. Ask the agent to check the page and section.`
      : null

  useEffect(() => {
    if (!focusedSection || !layout || !pageHtml || jumpedSection.current === sectionKey) return
    const matches = artifactSectionTargets(layout, focusedSection)
    if (matches.length !== 1) return
    const target = matches[0]
    if (!target || target.width <= 0 || target.height <= 0) return
    fragment.current = { x: target.left, y: target.top }
    canvas.current?.scrollTo?.({ left: target.left * scale, top: target.top * scale })
    jumpedSection.current = sectionKey
  }, [canvas, fragment, focusedSection, sectionKey, layout, pageHtml, scale])

  return sectionProblem
}
