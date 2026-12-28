// What a shared page holds, in words: on the Share card before it leaves, and in Open shared before
// anything is written.

import type { ShareContents, SharedComment, ShareKind } from "../core/share/types.ts"
import type { FoundKey } from "./api-share.ts"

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

const OMITTED_SHOWN = 4

/** The first few of a list that can be long. */
function someOf(names: readonly string[]): string {
  const rest = names.length - OMITTED_SHOWN
  return listed(rest > 1 ? [...names.slice(0, OMITTED_SHOWN), `${rest} more`] : names)
}

/** Files an agent takes for instructions that may be somebody else's. */
export const unsureWords = (names: readonly string[]): string =>
  `${someOf(names)} in this folder may have come with the page. Check ${names.length === 1 ? "it" : "them"} before an agent works here.`

/** Why a new version stands beside the one before it. */
export const besideWords = ([folder]: readonly string[]): string =>
  `The version before is still in “${folder}”. Test runners look into a folder of that name, so this one has a folder of its own.`

/** What is not in the page that opens, whether its sender or this App kept it out. */
export const omittedWords = (omitted: readonly string[]): string | null =>
  omitted.length === 0 ? null : `Not included: ${someOf(omitted)}`

/** Files of somebody else's page that got another name, and why. */
export function renamedWords(names: readonly string[]): string {
  const one = names.length === 1
  return `${several(names.length, "file")} that came with this page now ${one ? "ends" : "end"} in .txt: ${someOf(names)}. An agent could have taken ${one ? "it" : "them"} for your instructions.`
}

export const commentsWords = (n: number): string => several(n, "open comment")
export const linksWords = (n: number): string => several(n, "link")

const KINDS: Record<ShareKind | "page", string> = {
  artifact: "Artifact",
  plan: "Plan",
  verify: "Result",
  stage: "Stage page",
  review: "Review",
  page: "Plain page",
}

/** `design`: an artifact that is a design to build is called one. */
export const kindWords = (
  kind: ShareKind | "page",
  round: number | null,
  design?: boolean,
): string => {
  const name = design ? "Design" : KINDS[kind]
  return round === null ? name : `${name}, version ${round}`
}

export const dayWords = (at: number): string =>
  new Date(at).toLocaleDateString("en-GB", { day: "numeric", month: "long" })

const HALF_A_YEAR_MS = 182 * 86_400_000

/** The day, with its year where the day alone could mean two. */
const endDay = (ends: number): string =>
  Math.abs(ends - Date.now()) < HALF_A_YEAR_MS
    ? dayWords(ends)
    : `${dayWords(ends)} ${new Date(ends).getFullYear()}`

export const endsWords = (ends: number | null): string =>
  ends === null ? "No end date" : `Ends ${endDay(ends)}`

/** What the bar above a page says of its link. */
export const sharedUntilWords = (ends: number | null): string =>
  ends === null ? "Shared, no end date" : `Shared until ${endDay(ends)}`

/** What becomes of a link the person makes another one beside. */
export const stillWorksWords = (ends: number | null): string =>
  ends === null ? "keeps working" : `works until ${endDay(ends)}`

/** Asked before one link is deleted. */
export const DELETE_ASKS = "This link will stop working. Other links and downloaded copies stay."
/** ShipStatic took the deletion, and the address still opens. */
export const STILL_DELETING = "Deleting. It may still open for a few minutes"

/** The address as people read it: without the scheme and the last slash. */
export const plainAddress = (url: string): string =>
  url.replace(/^https:\/\//, "").replace(/\/$/, "")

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

/** Where a key was found; the first two places, and how many more there are. */
export function keyFoundWords({ found }: FoundKey): string {
  const places = [...new Set(found.map(({ where }) => where))]
  const more = places.length - 2
  const named = more > 0 ? [...places.slice(0, 2), several(more, "more place")] : places
  // The page and its text are what the sentence begins with.
  const plain = places.every((where) => where === "in the page" || where === "in its text")
  const told = plain ? "" : `, ${listed(named)}`
  return `This page seems to contain a key${told}.`
}
