// What `artifact check --render` says of a page as it was drawn: errors, blocked requests, and a page that
// does not fit its window.

import { WINDOW_HEIGHT } from "../../server/render-probes.ts"
import { blankWords } from "./artifact-blank.ts"
import type { drawViews } from "./artifact-render.ts"

type Drawn = Awaited<ReturnType<typeof drawViews>>

/** A page sized by its window: on its own it is fine, in the App its window is as tall as the page. */
export const growthNotes = (drawn: Drawn): string[] =>
  drawn.flatMap(({ width, grows }) =>
    grows === undefined
      ? []
      : [
          `${width}px: the page grows with its window, ${grows[0]}px tall in one of ${WINDOW_HEIGHT}px and ${grows[1]}px in one of ${WINDOW_HEIGHT * 2}px (vh, or a script that reads innerHeight). The App shows a page at its full length, where nothing sticks or follows the scroll: give a part that should an element inside body with a fixed height in px and overflow: auto.`,
        ],
  )

export function collectRenderFindings(drawn: Drawn) {
  const findings: { rule: string; message: string }[] = []
  for (const each of drawn) {
    const where = `${each.width}px ${each.theme}`
    if (each.png instanceof Error)
      findings.push({ rule: "render-failed", message: `${where}: ${each.png.message}` })
    for (const error of each.errors)
      findings.push({ rule: "runtime-error", message: `${where}: ${error}` })
    for (const url of each.blocked)
      findings.push({
        rule: "blocked-request",
        message: url.startsWith("file://")
          ? `${where}: ${url} was blocked; folder artifacts pack only statically referenced assets into the page — reference it in static HTML/CSS or inline it as a data: URL`
          : `${where}: ${url} was blocked; the page may load nothing from the network, so embed it`,
      })
    if (each.blank !== undefined)
      findings.push({ rule: "blank-page", message: `${where}: ${blankWords(each)}` })
    if (each.wide !== undefined && each.theme === "light")
      findings.push({
        rule: "wide-page",
        message: `${where}: the page is ${each.wide}px wide in a window of ${each.width}px, so it scrolls sideways; let its parts wrap or shrink, or give a wide one its own box with overflow-x: auto`,
      })
    if (each.unresponsive)
      findings.push({
        rule: "unresponsive-page",
        message: `${where}: the page stopped answering within 2 s of its picture, so the viewer cannot scroll it and it keeps a CPU core busy; a script is probably reacting to its own changes, so make it run once per element and stop observing while it writes`,
      })
  }
  return findings
}
