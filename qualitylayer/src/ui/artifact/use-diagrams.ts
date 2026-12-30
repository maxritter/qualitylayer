// The diagrams of a framed page, drawn by the App before the frame loads: the frame has no network and
// cannot fetch Mermaid itself. A page without one goes on untouched and at once.

import { useEffect, useReducer, useRef } from "react"
import { mayHoldDiagram } from "../../core/artifact/diagram-look.ts"
import { renderPageDiagram } from "../reader/mermaid-runtime.ts"

/** Pages with their diagrams in place, newest last. */
const PAGES_KEPT = 24
const pages = new Map<string, string>()
const drawings = new Map<string, Promise<string | null>>()
let count = 0

function draw(source: string): Promise<string | null> {
  count += 1
  return renderPageDiagram(`page-diagram-${count}`, source).catch(() => null)
}

/** The page with its diagrams drawn; one Mermaid cannot read keeps its text. */
async function drawPage(html: string): Promise<string> {
  // The HTML parser loads with the first page that has a diagram.
  const { diagramsNamed, fillDiagrams } = await import("../../core/artifact/diagrams.ts")
  const drawn = new Map<string, string>()
  for (const source of diagramsNamed(html)) {
    const known = drawings.get(source) ?? draw(source)
    drawings.set(source, known)
    const drawing = await known
    if (drawing !== null) drawn.set(source, drawing)
  }
  return fillDiagrams(html, drawn)
}

const keep = (html: string, drawn: string) => {
  pages.set(html, drawn)
  for (const old of [...pages.keys()].slice(0, Math.max(0, pages.size - PAGES_KEPT)))
    pages.delete(old)
}

type Page = { html: string; now?: string | undefined }
type PreparedPage = Page & { packed: string }

const ready = (html: string): string | undefined => (mayHoldDiagram(html) ? pages.get(html) : html)

function readyPage({ html, now }: Page): PreparedPage | null {
  const page = ready(html)
  const later = now === undefined ? undefined : ready(now)
  if (page === undefined || (now !== undefined && later === undefined)) return null
  return { html: page, now: later, packed: now ?? html }
}

/** The page to frame; what stood before until the next one is drawn, null before the first. */
export function useDiagrams(page: Page): PreparedPage | null {
  const [, drawnOne] = useReducer((n: number) => n + 1, 0)
  const last = useRef<PreparedPage | null>(null)
  const { html, now } = page
  const shown = readyPage(page)
  if (shown !== null) last.current = shown
  useEffect(() => {
    let live = true
    for (const each of [html, now]) {
      if (each === undefined || ready(each) !== undefined) continue
      void drawPage(each)
        .catch(() => each)
        .then((drawn) => {
          keep(each, drawn)
          if (live) drawnOne()
        })
    }
    return () => {
      live = false
    }
  }, [html, now])
  return last.current
}
