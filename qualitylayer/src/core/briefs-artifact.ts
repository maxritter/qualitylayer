// Artifact-check and artifact-review briefs for fresh-context visual reviewers.

import { BRIEF_RULES, briefProgressSection, briefText, type Helper } from "./briefs.ts"
import { shellQuote } from "./shell.ts"
import type { Task } from "./task/store.ts"

/** One artifact handed to a fresh check: its page, the four pictures to take of it, and what was asked for. */
export type ArtifactCheck = {
  id: string
  /** The page's name: the key of its pictures and review, the artifact's own name for a single page. */
  name: string
  /** The artifact `artifact shot` takes, when the page belongs to a folder draft; absent: `name`. */
  artifact?: string
  /** The page of that folder draft, as `artifact shot --page` takes it; absent for a single page. */
  page?: string
  /** The page on disk. */
  file: string
  /** Each picture to take, where it goes. */
  shots: { width: number; theme: "light" | "dark"; out: string }[]
  /**
   * Every page of a folder draft the check covers, when it covers more than one: one report for the
   * draft. The fields above then describe the first page and are not read.
   */
  pages?: { page: string; file: string; shots: ArtifactCheck["shots"] }[]
  /** The Plan's Done means, as written. */
  doneMeans: string
}

/** An artifact outside a task, handed to a fresh check: its page(s), the pictures to take and what was asked for. */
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
 * A fresh agent looks at one artifact the way the person will: the pictures at wide and phone width in
 * both themes, held against the Done means. Read-only; the session writes its report to the
 * artifact's review file.
 */
export function artifactCheckHelper(task: Task, check: ArtifactCheck): Helper {
  const artifact = check.artifact ?? check.name
  const covered =
    check.pages !== undefined && check.pages.length > 1
      ? check.pages
      : [{ page: check.page, file: check.file, shots: check.shots }]
  const shots = covered.flatMap((one) =>
    one.shots.map(
      (s) =>
        `- \`qualitylayer artifact shot ${shotTarget(artifact, one.page)} --width ${s.width} --theme ${s.theme} --out ${shellQuote(s.out)} --task ${task.slug}\``,
    ),
  )
  const renders = covered.map(
    (one) =>
      `Run \`qualitylayer artifact check ${shotTarget(artifact, one.page)} --render --task ${task.slug}\`.`,
  )
  const named =
    check.page !== undefined
      ? `page \`${check.page}\` of the artifact \`${artifact}\``
      : `named \`${check.name}\``
  const yours =
    covered.length > 1
      ? `The draft is the artifact \`${artifact}\`, and one report covers its ${covered.length} pages: ${covered.map((one) => `\`${one.page}\` (${one.file})`).join(", ")}.`
      : `The page is \`${check.file}\`, ${named}.`
  return {
    role: "artifact-check",
    id: check.id,
    when: "after-draft",
    brief: [
      briefText("artifact-check"),
      `## Your artifact\n\n${yours} The repository is \`${task.repoRoot}\`; change no file in it.`,
      `## The Done means\n\n${check.doneMeans !== "" ? check.doneMeans : "The Plan has no Done means yet: judge the artifact against its own first part."}`,
      `## The pictures\n\nThese picture files do not exist yet — run every capture command below first, then open each saved PNG:\n\n${shots.join("\n")}`,
      `## The render check\n\n${renders.join("\n")}`,
      briefProgressSection(check.id, "each picture"),
      BRIEF_RULES,
    ].join("\n\n"),
    fallback:
      "Look at the artifact again from the top as the person will, with no memory of how it was " +
      "drawn: take the four pictures, hold them against the Done means, and list the same findings yourself.",
  }
}

/**
 * The same fresh look as the Plan step's, for the calling agent to hand to a fresh subagent: the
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
