// The files behind the demo's stops, answered as the server answers them: a page without its proof section
// (the App draws the rows), a kept earlier copy with its rows, and the pictures a result page shows, which are
// also the evidence behind its rows.

import { withBridge } from "../../server/artifact-bridge.ts"
import type { TaskDetail } from "../api.ts"
import { DEMO_PAGES, type DemoPageKey, earlierPage, isDemoPage } from "./pages/index.ts"

const EMPTY_PROOF = /<section[^>]*data-ql-proof[^>]*><\/section>/

type Stops = Pick<TaskDetail, "stops">

const drawingOf = ({ stops }: Stops, file: string): DemoPageKey | undefined => {
  const page = Object.values(stops ?? {}).find((stop) => stop.page?.file === file)?.page
  return page && isDemoPage(page.revision) ? page.revision : undefined
}

/** The page of one of the task's stops; undefined for any other file. */
export async function demoStopHtml(task: Stops, file: string): Promise<string | undefined> {
  const drawing = drawingOf(task, file)
  if (drawing === undefined) return undefined
  return withBridge((await DEMO_PAGES[drawing]()).replace(EMPTY_PROOF, ""))
}

/** The copy the person saw or approved before, as it was kept: with the rows it had then. */
export async function demoKeptPage(task: Stops, file: string): Promise<string> {
  const drawing = drawingOf(task, file)
  const before = drawing === undefined ? undefined : earlierPage(drawing)
  if (before === undefined) throw new Error("No earlier copy of this page was kept.")
  const { fillProofSection } = await import("../../core/stop/proof-section.ts")
  const { billingRows } = await import("./task/proof.ts")
  return withBridge(
    fillProofSection(await DEMO_PAGES[before](), billingRows("planned", false), "planned"),
  )
}

/** A recorded screen of a result page: the picture the page itself shows, in the theme on screen. */
export async function pagePicture(
  drawing: DemoPageKey,
  shot: string,
  theme: "light" | "dark",
): Promise<string> {
  const html = await DEMO_PAGES[drawing]()
  const shots = [...html.matchAll(new RegExp(`<img[^>]*data-shot="${shot}"[^>]*>`, "g"))]
  const wanted = shots.find(([tag]) => tag.includes(theme === "dark" ? 'class="dk"' : 'class="lt"'))
  const source = /src="([^"]+)"/.exec((wanted ?? shots[0])?.[0] ?? "")?.[1]
  if (source === undefined) throw new Error(`The page shows no picture "${shot}".`)
  return source
}

export const shownTheme = (): "light" | "dark" =>
  typeof document !== "undefined" &&
  getComputedStyle(document.documentElement).colorScheme === "dark"
    ? "dark"
    : "light"
