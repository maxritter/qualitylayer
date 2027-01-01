// The brief of `artifact review`, for a fresh-context visual reviewer.

import { BRIEF_RULES, briefText } from "./briefs.ts"

/** An artifact handed to a fresh check: its page(s), the pictures to take and what was asked for. */
export type ArtifactReview = {
  /** The artifact's name, as `artifact shot` takes it. */
  artifact: string
  /** The page of a folder artifact, as `artifact shot --page` takes it; absent for a single page. */
  page?: string
  /** The page on disk. */
  file: string
  repoRoot: string
  /** The workflow task whose draft this is, for the capture commands; absent for a project artifact. */
  task?: string
  /** Each picture to take: the artifact's width, then a phone's, light and dark. */
  views: { width: number; theme: "light" | "dark" }[]
  /** Every page of a multi-page folder artifact when reviewing the whole folder without `--page`. */
  pages?: { page: string; file: string; views: { width: number; theme: "light" | "dark" }[] }[]
  /** What the person asked for, else the artifact's purpose: the acceptance points. Empty when neither is known. */
  asked: string
}

/** What `artifact shot` is told to draw: the artifact, and its page when it is a folder's. */
const shotTarget = (artifact: string, page: string | undefined): string =>
  page !== undefined ? `${artifact} --page ${page}` : artifact

/**
 * For the calling agent to hand to a fresh subagent, which looks at the artifact as the person will: the
 * pictures at the artifact's width and a phone's in both themes, held against what was asked for.
 * Read-only; the subagent's last message is its report.
 */
export function artifactReviewBrief(review: ArtifactReview, commandHeader: string): string {
  const scope = review.task !== undefined ? ` --task ${review.task}` : ""
  const covered =
    review.pages !== undefined && review.pages.length > 1
      ? review.pages
      : [{ page: review.page, file: review.file, views: review.views }]
  const pictures = covered.flatMap((one) => {
    const target = shotTarget(review.artifact, one.page)
    return one.views.map(
      (v) =>
        `- \`qualitylayer artifact shot ${target} --width ${v.width} --theme ${v.theme}${scope}\``,
    )
  })
  const renders = covered.map(
    (one) =>
      `Run \`qualitylayer artifact check ${shotTarget(review.artifact, one.page)} --render${scope}\`.`,
  )
  const named =
    review.page !== undefined
      ? `page \`${review.page}\` of the artifact \`${review.artifact}\``
      : `named \`${review.artifact}\``
  const yours =
    covered.length > 1
      ? `The artifact is \`${review.artifact}\`, and one report covers its ${covered.length} pages: ${covered.map((one) => `\`${one.page}\` (${one.file})`).join(", ")}.`
      : `The page is \`${review.file}\`, ${named}.`
  return [
    commandHeader,
    briefText("artifact-check"),
    `## Your artifact\n\n${yours} The repository is \`${review.repoRoot}\`; change no file in it.`,
    `## The acceptance points\n\n${review.asked !== "" ? review.asked : "Nobody wrote down what was asked for: judge the artifact against its own first part."}`,
    `## The pictures\n\nThese picture files do not exist yet — run every capture command below first (each prints where its PNG is saved), then open each picture:\n\n${pictures.join("\n")}`,
    `## The render check\n\n${renders.join("\n")}`,
    BRIEF_RULES,
  ].join("\n\n")
}
