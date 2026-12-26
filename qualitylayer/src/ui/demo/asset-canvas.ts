import { arrange, validateLayout } from "../../core/artifact/canvas-layout.ts"
import { canvasIndex } from "../../core/artifact/canvas-source.ts"
import type { CanvasDocument, CanvasLayout } from "../../core/artifact/canvas-types.ts"
import { artifactThumb } from "./artifact-thumbs.ts"
import { createDemoArtifacts } from "./artifacts.ts"
import billingPreviews from "./billing-previews.json" with { type: "json" }
import { FLAGSHIP_ARTIFACTS } from "./flagship-mockups.ts"
import { switchPanel } from "./queue-console.ts"
import { DemoRefusal } from "./refusal.ts"

type DemoDoc = CanvasDocument & { image?: string }
const PAGES = createDemoArtifacts({ markOf: () => undefined, projects: () => [] })

/** The page the viewer shows for this file: a Library page, a flagship design, or the queue sketch. */
const sourceOf = (file: string) =>
  (FLAGSHIP_ARTIFACTS[file]?.() ?? PAGES.page(file)) || switchPanel()

/** The site takes no pictures: the page itself, drawn inside an image at the size of its view. */
function pictureOf(source: string, theme: "light" | "dark"): string {
  if (typeof DOMParser === "undefined") return artifactThumb("app")
  const page = new DOMParser().parseFromString(source, "text/html")
  for (const script of page.querySelectorAll("script")) script.remove()
  page.body.style.minHeight = "740px"
  const body = new XMLSerializer().serializeToString(page.documentElement)
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1100" height="740" style="color-scheme:${theme}"><foreignObject width="100%" height="100%">${body}</foreignObject></svg>`
  return `data:image/svg+xml,${encodeURIComponent(svg)}`
}

function initial(file: string, source: string): DemoDoc {
  const screens = canvasIndex(source).screens.map((s) => ({
    ...s,
    elements: s.elements.map((element) => ({ ...element, editable: false })),
  }))
  if (file === "artifacts/billing-mode.html") {
    const primary = screens.find((s) => s.id === "default")
    if (primary) primary.title = "Usage overview"
    screens.push(
      { id: "loading", title: "Loading", state: "Loading", elements: [] },
      { id: "error", title: "Service error", state: "Error", elements: [] },
    )
  }
  return {
    version: 1,
    revision: "0",
    sourceRevision: "demo",
    pages: ["Explore"],
    frames: [
      {
        id: "main",
        name: "Original",
        page: "Explore",
        source: "original",
        theme:
          typeof document !== "undefined" &&
          getComputedStyle(document.documentElement).colorScheme === "dark"
            ? "dark"
            : "light",
        width: 1100,
        height: 740,
        x: 0,
        y: 0,
      },
    ],
    links: [],
    screens,
    variations: [],
  }
}

type DemoEntry = { source: string; doc: DemoDoc; past: CanvasLayout[]; future: CanvasLayout[] }

function pictured({ doc, source }: DemoEntry, file: string, params: URLSearchParams): DemoDoc {
  const theme = params.get("theme") === "dark" ? "dark" : "light"
  const state = params.get("section") || "default"
  const sample = billingPreviews[`${theme}-${state}` as keyof typeof billingPreviews]
  return {
    ...doc,
    image: file === "artifacts/billing-mode.html" && sample ? sample : pictureOf(source, theme),
  }
}

const layoutOf = ({ doc }: DemoEntry): CanvasLayout =>
  structuredClone({ frames: doc.frames, pages: doc.pages, links: doc.links })

/** Undo or Redo: the layout before, or after, the last change. */
function step(entry: DemoEntry, undo: boolean) {
  const [from, to] = undo ? [entry.past, entry.future] : [entry.future, entry.past]
  const previous = from.pop()
  if (!previous) throw new DemoRefusal("canvas-history")
  to.push(layoutOf(entry))
  Object.assign(entry.doc, previous)
}

function rearrange(entry: DemoEntry, change: Record<string, unknown>) {
  const { doc, past, future } = entry
  const next = layoutOf(entry)
  const id = change.kind === "fork" ? crypto.randomUUID() : undefined
  arrange(next, change, id)
  validateLayout(next)
  past.push(layoutOf(entry))
  if (past.length > 15) past.shift()
  future.length = 0
  if (id)
    doc.variations.push({
      id,
      html: entry.source,
      revision: id,
      basedOn: "demo",
      screens: doc.screens,
    })
  Object.assign(doc, next)
}

/** A page of the demo as the App's own viewer reads it. */
type DemoRead = (where: { scope: "task"; id: string }, file: string) => Promise<string>
const STOP_PAGE = /^artifacts\/page-[\w-]+\.html$/

/** A stop's page is drawn from the task it belongs to; every other page the demo knows by its file. */
async function opened(file: string, task: string, read?: DemoRead): Promise<DemoEntry> {
  const known = () =>
    typeof document === "undefined" ? "<main id='demo'>Demo</main>" : sourceOf(file)
  const source =
    read && STOP_PAGE.test(file) ? await read({ scope: "task", id: task }, file) : known()
  return { source, doc: initial(file, source), past: [], future: [] }
}

/** Demonstration data belongs to this tab. The public site never calls the local file or capture APIs. */
export function demoCanvas(read?: DemoRead) {
  const docs = new Map<string, DemoEntry>()
  return async (url: URL, change: Record<string, unknown>): Promise<DemoDoc> => {
    const path = url.pathname.split("/")
    const file = decodeURIComponent(path.at(-2) ?? "")
    const key = path.slice(0, -1).join("/")
    const entry = docs.get(key) ?? (await opened(file, decodeURIComponent(path.at(-4) ?? ""), read))
    docs.set(key, entry)
    const { doc } = entry
    if (path.at(-1) === "canvas-picture") return pictured(entry, file, url.searchParams)
    if (path.at(-1) !== "canvas") throw new DemoRefusal("canvas-project")
    if (!change.kind) return doc
    if (change.expected !== doc.revision) throw new DemoRefusal("canvas-changed")
    // The demo keeps one page: choosing a variation shows the way back, nothing more.
    if (change.kind === "adopt") return doc
    if (change.kind === "undoLast" || change.kind === "redoLast")
      step(entry, change.kind === "undoLast")
    else rearrange(entry, change)
    doc.revision = crypto.randomUUID()
    doc.canUndo = entry.past.length > 0
    doc.canRedo = entry.future.length > 0
    return doc
  }
}
