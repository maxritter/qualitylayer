// The pull request as a page: when a task has one to read, where the page is, and its text cut into
// the sections it was written in. The words are the ones on GitHub once the pull request was read
// there; before that, the description Create pull request offers.

import { proseLines, sectionRanges } from "../../../core/docs/rules/types.ts"
import type { PrText } from "../../../core/ship/pr-record.ts"
import type { TaskDetail } from "../../api.ts"
import { routeHash } from "../../hooks.ts"
import { inReview, PULL_REQUEST_VIEW } from "../../model-core.ts"
import { canCreatePullRequest, publicDescription } from "./CreatePrSheet.tsx"

/** There is a pull request to read: one that was opened, or the one Create pull request would open. */
export const hasPullRequestPage = (task: TaskDetail): boolean =>
  task.type !== "review" &&
  inReview(task) &&
  (task.pullRequest !== undefined || canCreatePullRequest(task))

export const pullRequestHref = (task: Pick<TaskDetail, "id">): string =>
  routeHash({ view: "task", id: task.id, doc: PULL_REQUEST_VIEW })

const draftOf = (task: Pick<TaskDetail, "prDescription">): string =>
  publicDescription(task.prDescription ?? "")

export const pullRequestText = (
  task: Pick<TaskDetail, "title" | "prDescription" | "prText">,
): PrText => task.prText ?? { title: task.title, body: draftOf(task) }

export type PrSection = {
  /** Empty for words written above the first heading. */
  heading: string
  text: string
  /** The words are the ones made from the task's records, so the records can stand beside them. */
  recorded: boolean
}

/** A text by its `## ` headings, each section's words under its own. */
export function cut(markdown: string): { heading: string; text: string }[] {
  const lines = markdown.split(/\r?\n/)
  const between = (start: number, end: number) => lines.slice(start, end).join("\n").trim()
  const ranges = sectionRanges(markdown)
  const lead = between(0, (ranges[0]?.start ?? lines.length + 1) - 1)
  return [
    ...(lead === "" ? [] : [{ heading: "", text: lead }]),
    ...ranges.map(({ heading, start, end }) => ({ heading, text: between(start, end - 1) })),
  ]
}

/** `![alt](https://…)`, or as much of it as the line holds: only a closed one ends in its ")". */
const PICTURE = /!\[([^\]]*)(?:$|\](?:\((https?:[^\s)]+)(?:\s[^)]*)?($|\)))?)/g

/**
 * A picture someone put into the text on GitHub, as a link to it: the App loads nothing from the web,
 * and shows raw HTML as text.
 */
function picturesAsLinks(markdown: string): string {
  const prose = new Set(proseLines(markdown).map(({ line }) => line))
  const link = (alt: string, url: string) => `[${alt.trim() || "Picture"}](${url})`
  return markdown
    .split("\n")
    .map((line, index) =>
      prose.has(index + 1)
        ? line
            .replace(PICTURE, (all, alt, url, end) => (end === ")" ? link(alt, url) : all))
            .replace(/<img\b[^>]*\bsrc="(https?:[^"\s]+)"[^>]*>/gi, (tag, url) =>
              link(/\balt="([^"[\]]*)"/i.exec(tag)?.[1] ?? "", url),
            )
        : line,
    )
    .join("\n")
}

export function pullRequestSections(
  task: Pick<TaskDetail, "title" | "prDescription" | "prText">,
): PrSection[] {
  const drafted = new Map(cut(draftOf(task)).map(({ heading, text }) => [heading, text]))
  return cut(pullRequestText(task).body).map(({ heading, text }) => {
    const recorded = drafted.get(heading) === text
    return { heading, text: recorded ? text : picturesAsLinks(text), recorded }
  })
}
