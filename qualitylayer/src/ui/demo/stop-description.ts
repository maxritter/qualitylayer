// The pull request a demo task proposes, written out from its result page and its records by the exporter itself
// (`core/ship/pr-body.ts`), so the draft, the page and the proof always say the same.

import type { TaskDetail } from "../api.ts"
import { DEMO_PAGES, isDemoPage } from "./pages/index.ts"
import { atYourReview } from "./verify-mode.ts"

async function resultPage({ stops }: Pick<TaskDetail, "stops">): Promise<string | null> {
  const result = stops?.verify
  const drawing = result?.page?.revision ?? ""
  if (!result || !isDemoPage(drawing)) return null
  const { fillProofSection } = await import("../../core/stop/proof-section.ts")
  const html = await DEMO_PAGES[drawing]()
  return fillProofSection(html, result.proof, "result", result.facts?.words)
}

/** The description to edit; null for a task whose result has no page. */
export async function resultDescription(task: Pick<TaskDetail, "stops">): Promise<string | null> {
  const page = await resultPage(task)
  if (page === null) return null
  const [{ pageMarkdown }, { pageBody }] = await Promise.all([
    import("../../core/stop/markdown.ts"),
    import("../../core/ship/pr-text.ts"),
  ])
  return pageBody(pageMarkdown(page, { title: false }))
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
