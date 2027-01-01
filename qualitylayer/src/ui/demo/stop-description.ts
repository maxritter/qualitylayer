// The pull request a demo task proposes, written out from its result page and its records by the exporter itself
// (`core/ship/pr-body.ts`), so the draft, the page and the proof always say the same.

import type { PublishFacts } from "../../core/ship/publish-facts.ts"
import type { TaskDetail } from "../api.ts"
import { DEMO_PAGES, isDemoPage } from "./pages/index.ts"
import { SCREEN_FILES, withScreenNames } from "./recorded-screens.ts"
import { atYourReview } from "./verify-mode.ts"

async function resultPage({ stops }: Pick<TaskDetail, "stops">): Promise<string | null> {
  const result = stops?.verify
  const drawing = result?.page?.revision ?? ""
  if (!result || !isDemoPage(drawing)) return null
  const { fillProofSection } = await import("../../core/stop/proof-section.ts")
  const html = await DEMO_PAGES[drawing]()
  return fillProofSection(html, result.proof, result.facts?.words)
}

/** The description to edit; null for a task whose result has no page. */
export async function resultDescription(
  task: Pick<TaskDetail, "stops" | "title">,
): Promise<string | null> {
  const page = await resultPage(task)
  return page === null ? null : textOf(page, task.title)
}

async function textOf(page: string, title: string): Promise<string> {
  const [{ pageMarkdown }, { ownHeading, pageBody }] = await Promise.all([
    import("../../core/stop/markdown.ts"),
    import("../../core/ship/pr-text.ts"),
  ])
  return pageBody(
    [ownHeading(page, title), pageMarkdown(page, { title: false })].filter(Boolean).join("\n\n"),
  )
}

/** The description with the page's recorded screens in it; undefined for a page that shows none. */
export async function picturedDescription(
  task: Pick<TaskDetail, "stops" | "title">,
): Promise<PublishFacts["pictured"]> {
  const page = await resultPage(task)
  if (page === null) return undefined
  const { placedPictures } = await import("../../core/stop/evidence-pictures.ts")
  const placed = placedPictures(withScreenNames(page), new Set(SCREEN_FILES))
  const text = await textOf(placed.html, task.title)
  const pictures = placed.shown(text)
  return pictures.length === 0 ? undefined : { body: placed.write(text), pictures }
}

/** The task with its pull request written, once the change is the person's or approved. */
export async function withDescription(task: TaskDetail): Promise<TaskDetail> {
  if (task.stage !== "shipped" && !atYourReview(task)) return task
  const written = await resultDescription(task)
  return written === null ? task : { ...task, prDescription: written }
}

/** The result in one paragraph, for the commit; empty where no page says it. */
export async function resultLead(task: Pick<TaskDetail, "stops">): Promise<string> {
  const page = await resultPage(task)
  return page === null ? "" : (await import("../../core/stop/markdown.ts")).pageLead(page)
}
