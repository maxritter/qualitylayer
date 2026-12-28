import {
  ArrowRightLeftIcon,
  BlocksIcon,
  ChartNetworkIcon,
  SplineIcon,
  WaypointsIcon,
} from "lucide-react"
import { useCallback, useEffect, useState } from "react"
import {
  type DiagramTheme,
  diagramKind,
  endLifelines,
  mermaidConfig,
  normalizeMermaidSyntax,
  titleGroupsLeft,
} from "../../core/docs/mermaid-style.ts"
import {
  asPartOfPage,
  pageDiagramConfig,
  pageDiagramSource,
} from "../../core/docs/page-diagram-style.ts"
import { ZOOM_MAX, ZOOM_MIN, ZOOM_STEP } from "./pan-zoom.ts"
import { RISK_TIP } from "./VisualLegend.tsx"

export type Renderer = (id: string, source: string, theme: string) => Promise<string>

export { diagramKind, endLifelines }

/**
 * One diagram's zoom, shared by the inline block and the fullscreen view: steps
 * of ×1.25 between 0.25 and 4, `fit` back to 1, and the keys + − 0 for a focused view.
 */
export function useDiagramZoom() {
  const [zoom, setZoom] = useState(1)
  const zoomIn = useCallback(() => setZoom((z) => Math.min(ZOOM_MAX, z * ZOOM_STEP)), [])
  const zoomOut = useCallback(() => setZoom((z) => Math.max(ZOOM_MIN, z / ZOOM_STEP)), [])
  const fit = useCallback(() => setZoom(1), [])
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "+" || e.key === "=") zoomIn()
    if (e.key === "-" || e.key === "−") zoomOut()
    if (e.key === "0") fit()
  }
  return { zoom, zoomIn, zoomOut, fit, onKeyDown }
}

type MermaidModule = typeof import("mermaid")

/**
 * The Cockpit fetches Mermaid as a file of its own (mermaid-entry.ts), so the page's script stays
 * small; the address is made at run time, so the bundler leaves it out of app.js.
 */
let loadMermaid = (): Promise<MermaidModule> =>
  import(
    /* @vite-ignore */ new URL("/mermaid.js", window.location.href).href
  ) as Promise<MermaidModule>

/** Where Mermaid comes from on a page that is not the Cockpit (the website's demonstration bundles it). */
export function loadMermaidFrom(load: () => Promise<MermaidModule>): void {
  loadMermaid = load
}

function drawingRoom(): HTMLElement {
  const known = document.getElementById("mermaid-room")
  if (known !== null) return known
  const room = document.createElement("div")
  room.id = "mermaid-room"
  room.setAttribute("aria-hidden", "true")
  room.style.cssText =
    "position:fixed;top:0;left:0;width:100vw;height:0;overflow:hidden;visibility:hidden;pointer-events:none"
  document.body.append(room)
  return room
}

/** The theme a drawing is made for: the one asked, else the page's own (its setting, then the system's). */
export function diagramTheme(asked?: string): DiagramTheme {
  if (asked === "light" || asked === "dark") return asked
  const set = typeof document === "undefined" ? undefined : document.documentElement.dataset.theme
  if (set === "light" || set === "dark") return set
  return typeof matchMedia === "function" && matchMedia("(prefers-color-scheme: dark)").matches
    ? "dark"
    : "light"
}

export function usePageTheme(): DiagramTheme {
  const [theme, setTheme] = useState<DiagramTheme>(() => diagramTheme())
  useEffect(() => {
    const update = () => setTheme(diagramTheme())
    const watch = new MutationObserver(update)
    watch.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme", "class"],
    })
    const media =
      typeof matchMedia === "function" ? matchMedia("(prefers-color-scheme: dark)") : null
    media?.addEventListener("change", update)
    update()
    return () => {
      watch.disconnect()
      media?.removeEventListener("change", update)
    }
  }, [])
  return theme
}

function riskTips(svg: string): string {
  return svg.replace(
    /(<g\b[^>]*\bclass="[^"]*\b(?:risky|risk)\b[^"]*"[^>]*>)/g,
    `$1<title>Risk: ${RISK_TIP.charAt(0).toLowerCase()}${RISK_TIP.slice(1)}</title>`,
  )
}

/** Mermaid holds one configuration: a drawing ends before the next one sets its own. */
let drawing: Promise<unknown> = Promise.resolve()

function inTurn(draw: () => Promise<string>): Promise<string> {
  const next = drawing.then(draw)
  drawing = next.catch(() => undefined)
  return next
}

type Config = ReturnType<typeof mermaidConfig>

async function drawOne(id: string, source: string, config: Config): Promise<string> {
  const mermaid = (await loadMermaid()).default
  mermaid.initialize(config)
  try {
    const { svg } = await mermaid.render(id, source, drawingRoom())
    return titleGroupsLeft(endLifelines(svg))
  } finally {
    document.getElementById(`d${id}`)?.remove()
    document.getElementById(id)?.remove()
  }
}

export const renderWithMermaid: Renderer = (id, source, theme) =>
  inTurn(async () =>
    riskTips(await drawOne(id, normalizeMermaidSyntax(source), mermaidConfig(diagramTheme(theme)))),
  )

/** A diagram of a drawn page, in the page's own colours for both themes. */
export const renderPageDiagram = (id: string, source: string): Promise<string> =>
  inTurn(async () =>
    asPartOfPage(await drawOne(id, pageDiagramSource(source), pageDiagramConfig()), source),
  )

export type KindCaption = { word: string; icon: typeof SplineIcon; tip: string }

const KIND_CAPTION: Record<string, KindCaption> = {
  flow: { word: "Flow", icon: SplineIcon, tip: "A rule and its outcomes" },
  sequence: { word: "Sequence", icon: ArrowRightLeftIcon, tip: "Who talks to whom, in order" },
  state: { word: "State", icon: WaypointsIcon, tip: "What it can be and what moves it" },
  architecture: { word: "Architecture", icon: BlocksIcon, tip: "What exists and how it connects" },
  class: { word: "Class", icon: ChartNetworkIcon, tip: "The types and how they relate" },
  data: { word: "Data", icon: ChartNetworkIcon, tip: "The records and how they relate" },
  commands: { word: "Commands", icon: ChartNetworkIcon, tip: "The commands and their options" },
}

const LENS_QUESTION: Record<string, string> = {
  "request-lifecycle": "how a request enters and is handled",
  "data-flow": "where data comes from and lands",
  "state-transitions": "which states exist and what moves between them",
  "route-page-map": "which pages exist and how you move between them",
  "command-surface": "the commands and what they dispatch",
  "external-integrations": "what it talks to outside, and why",
  "dependency-map": "what depends on what",
  orchestration: "who publishes and who listens",
  storage: "how the stores relate",
  architecture: "what exists and how it connects",
  sequence: "who talks to whom, in order",
  state: "what it can be and what moves it",
  data: "the records and how they relate",
  screens: "the pages and how you move between them",
  commands: "the commands and their options",
  services: "what it talks to outside, and why",
  flow: "a rule and its outcomes",
}

export function kindCaption(source: string, kind?: string): KindCaption {
  const own = KIND_CAPTION[diagramKind(source)] ?? KIND_CAPTION.architecture
  if (own === undefined) return { word: "Diagram", icon: ChartNetworkIcon, tip: "" }
  const named = kind !== undefined ? KIND_CAPTION[kind] : undefined
  if (named !== undefined) return named
  if (kind !== undefined && kind !== "")
    return { word: kind, icon: own.icon, tip: LENS_QUESTION[kind] ?? own.tip }
  return own
}

export const svgMarks = (svg: string) =>
  [...new DOMParser().parseFromString(svg, "image/svg+xml").querySelectorAll("[class]")].flatMap(
    (element) => (element.getAttribute("class") ?? "").split(/\s+/),
  )
