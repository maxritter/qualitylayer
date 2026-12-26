// What a shared page holds, in words: on the Share card before it leaves, and in Open shared before
// anything is written.

import type { ShareContents, SharedComment, ShareKind } from "../core/share/types.ts"

const several = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`

/** `a`, `a and b`, `a, b and c`. */
export function listed(parts: readonly string[]): string {
  const said = parts.filter(Boolean)
  return said.length < 2 ? (said[0] ?? "") : `${said.slice(0, -1).join(", ")} and ${said.at(-1)}`
}

type Held = { kind: ShareKind | "page"; contents: ShareContents }

function pagesWords({ kind, contents: { pages, files } }: Held, unit: string): string[] {
  if (kind === "plan") return files > 0 ? ["The Plan page", "its text"] : ["The Plan’s text"]
  if (kind === "verify") return files > 0 ? ["The result page"] : ["The result’s text"]
  if (kind === "page") return ["One page, without its source"]
  return [pages.length > 1 ? `All ${pages.length} ${unit}s` : `The ${unit}`]
}

/** `The Plan page, its text and 2 designs`; the comments are told apart, as the sender chooses them. */
export const holdsWords = (held: Held, unit = "page", comments = 0): string =>
  listed([
    ...pagesWords(held, unit),
    ...(
      [
        [held.contents.designs.length, "design"],
        [held.contents.variations, "variation"],
        [held.contents.notes, "note"],
        [comments, "open comment"],
      ] as const
    ).map(([n, one]) => (n > 0 ? several(n, one) : "")),
  ])

export const commentsWords = (n: number): string => several(n, "open comment")

const KINDS: Record<ShareKind | "page", string> = {
  artifact: "Artifact",
  plan: "Plan",
  verify: "Result",
  stage: "Stage page",
  review: "Review",
  page: "Plain page",
}

export const kindWords = (kind: ShareKind | "page", round: number | null): string =>
  round === null ? KINDS[kind] : `${KINDS[kind]}, version ${round}`

export const dayWords = (at: number): string =>
  new Date(at).toLocaleDateString("en-GB", { day: "numeric", month: "long" })

/** Where a comment stands: its page, its section or the words it is about. */
export const commentPlace = ({ page, section, quote }: SharedComment): string =>
  [page?.replace(/\.html$/, ""), section, quote ? `“${quote}”` : ""].filter(Boolean).join(" · ")

/** What went wrong, for the person: the server's sentence, or that nobody answered. */
export function shareProblem(cause: unknown, late: string): string {
  if (cause instanceof DOMException) return late
  return cause instanceof Error && cause.message !== "Failed to fetch"
    ? cause.message
    : "The App did not answer. Try again."
}
