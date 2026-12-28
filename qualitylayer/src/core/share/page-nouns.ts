// What a shared page is called and what a task does with it. Free of imports besides types, so the App
// and an agent name the same page the same way.

import type { SharePreview } from "./types.ts"

export type SharedNoun = "design" | "plan" | "result" | "review" | "page"

/** What the page really is. One without QualityLayer's data, or one of a factory's own stage, is a page. */
export function sharedNoun({ kind, design }: Pick<SharePreview, "kind" | "design">): SharedNoun {
  if (design === true) return "design"
  if (kind === "verify") return "result"
  return kind === "plan" || kind === "review" ? kind : "page"
}

/** A task's request when the person adds no words of their own. */
export const START_WORDS: Record<SharedNoun, string> = {
  design: "Build the design someone shared with me",
  plan: "Implement the plan someone shared with me",
  result: "Plan what follows from the result someone shared with me",
  review: "Fix what the review someone shared with me found",
  page: "Plan a change from the page someone shared with me",
}

/** What the agent is told to do with it. */
export const AGENT_WORDS: Record<SharedNoun, string> = {
  design: "Build this design",
  plan: "Start from this plan",
  result: "This task follows on from this result",
  review: "This task fixes what this review found",
  page: "This task starts from this page",
}
