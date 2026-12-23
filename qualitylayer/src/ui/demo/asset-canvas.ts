import { arrange, validateLayout } from "../../core/artifact/canvas-layout.ts"
import { canvasIndex } from "../../core/artifact/canvas-source.ts"
import type { CanvasDocument, CanvasLayout } from "../../core/artifact/canvas-types.ts"
import { artifactThumb } from "./artifact-thumbs.ts"
import billingPreviews from "./billing-previews.json" with { type: "json" }
import { FLAGSHIP_ARTIFACTS } from "./flagship-mockups.ts"
import { switchPanel } from "./queue-console.ts"

type DemoDoc = CanvasDocument & { image?: string }
function initial(file: string): DemoDoc {
  const source =
    typeof document === "undefined"
      ? "<main id='demo'>Demo</main>"
      : (FLAGSHIP_ARTIFACTS[file] ?? switchPanel)()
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

/** Demonstration data belongs to this tab. The public site never calls the local file or capture APIs. */
export function demoCanvas() {
  const docs = new Map<string, { doc: DemoDoc; past: CanvasLayout[]; future: CanvasLayout[] }>()
  return async (url: URL, change: Record<string, unknown>): Promise<DemoDoc> => {
    const path = url.pathname.split("/")
    const file = decodeURIComponent(path.at(-2) ?? "")
    const key = path.slice(0, -1).join("/")
    const entry = docs.get(key) ?? { doc: initial(file), past: [], future: [] }
    docs.set(key, entry)
    const { doc, past, future } = entry
    if (path.at(-1) === "canvas-picture") {
      const theme = url.searchParams.get("theme") === "dark" ? "dark" : "light"
      const state = url.searchParams.get("section") || "default"
      const sample = billingPreviews[`${theme}-${state}` as keyof typeof billingPreviews]
      return {
        ...doc,
        image: file === "artifacts/billing-mode.html" && sample ? sample : artifactThumb("app"),
      }
    }
    if (path.at(-1) !== "canvas")
      throw Error("Open a local project to work with saved selections and Product records.")
    if (!change.kind) return doc
    if (change.expected !== doc.revision) throw Error("Reload the demo to continue.")
    const snapshot = structuredClone({ frames: doc.frames, pages: doc.pages, links: doc.links })
    if (change.kind === "undoLast" || change.kind === "redoLast") {
      const undo = change.kind === "undoLast"
      const previous = (undo ? past : future).pop()
      if (!previous) throw Error("There are no more changes in that direction.")
      ;(undo ? future : past).push(snapshot)
      Object.assign(doc, previous)
    } else {
      const next = structuredClone(snapshot)
      const id = change.kind === "fork" ? crypto.randomUUID() : undefined
      arrange(next, change, id)
      validateLayout(next)
      if (id)
        doc.variations.push({
          id,
          html: (FLAGSHIP_ARTIFACTS[file] ?? switchPanel)(),
          revision: id,
          basedOn: "demo",
          screens: doc.screens,
        })
      Object.assign(doc, next)
      past.push(snapshot)
      if (past.length > 15) past.shift()
      future.length = 0
    }
    doc.revision = crypto.randomUUID()
    doc.canUndo = past.length > 0
    doc.canRedo = future.length > 0
    return doc
  }
}
