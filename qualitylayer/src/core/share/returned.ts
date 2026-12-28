// A page this task shared came back changed: what differs from the page and the text that are here, for
// the agent that draws the page and keeps its document. All of it is someone else's proposal.

import { withoutPageFont } from "../../server/page-font.ts"
import { listed, pageChanges } from "../artifact/page-changes.ts"
import { showDiff } from "../gate/plan-diff.ts"
import { lineOps } from "../line-diff.ts"
import { quotedBlock } from "../quoted.ts"
import { fillProofSection } from "../stop/proof-section.ts"
import { type Bundle, PLAN_TEXT, type SharedFile, textOf } from "./bundle.ts"
import { withoutMarks } from "./clean.ts"
import { commentsText } from "./comments.ts"
import type { Gathered } from "./gather.ts"
import { planDesigns } from "./plan-designs.ts"

/** Enough to bring a plan in line; a text that changed more is read whole on the page. */
const TEXT_MAX = 16_000

/** The page as its agent writes one: no rows, no type and no picture of ours are taken from it. */
export const pageSource = (html: string): string =>
  fillProofSection(withoutMarks(withoutPageFont(html)), [], "planned")

const planOf = ({ documents }: Pick<Bundle, "documents">): string | undefined => {
  const plan = documents.find(({ path }) => path === PLAN_TEXT)
  return plan && textOf(plan)
}

function textChanges(before: string | undefined, after: string | undefined): string {
  if (before === undefined || after === undefined || before === after) return ""
  const changes = showDiff(lineOps(before.split(/\r?\n/), after.split(/\r?\n/)))
  return changes.length > TEXT_MAX
    ? `${changes.slice(0, TEXT_MAX).trimEnd()}\n… and more, too much to list here.`
    : changes
}

/** The designs of a returned plan that are not the ones here. */
export function changedDesigns(mine: Pick<Gathered, "designs">, theirs: Bundle): SharedFile[] {
  const here = new Map(mine.designs.map((file) => [file.path, textOf(file)]))
  return planDesigns(theirs).filter((file) => here.get(file.path) !== textOf(file))
}

/** For a page whose changes take too long to find. */
export const NOT_LISTED = quotedBlock("The page changed too much to list here. Read it whole.")

/**
 * What changed, quoted; empty when nothing did. `designs`: where the changed designs of the plan were
 * put, as paths from the task's folder.
 */
export function returnedWords(
  { mine, page }: { mine: Pick<Gathered, "designs" | "documents">; page: string },
  theirs: Bundle,
  designs: readonly string[],
): string {
  const [came] = theirs.files
  const changes = came === undefined ? [] : pageChanges(pageSource(page), pageSource(textOf(came)))
  const parts: [string, string][] = [
    ["Changed on the page:", listed(changes)],
    ["Changed in the plan's text (- here, + theirs):", textChanges(planOf(mine), planOf(theirs))],
    ["Changed designs, put beside the ones here:", designs.join("\n")],
    ["Open comments that came along:", commentsText(theirs.comments)],
  ]
  return quotedBlock(
    parts.flatMap(([head, text]) => (text === "" ? [] : [`${head}\n${text}`])).join("\n\n"),
  )
}

/** What is new in a later version of a design, quoted; `null` where a folder of pages came. */
export function designChanges(
  pages: { before: string; after: string } | null,
  comments: Bundle["comments"],
): string {
  const changes = pages ? listed(pageChanges(pages.before, pages.after)) : ""
  const said = commentsText(comments)
  return quotedBlock(
    [
      changes === "" ? "" : `Changed on the page:\n${changes}`,
      said === "" ? "" : `Open comments that came along:\n${said}`,
    ]
      .filter(Boolean)
      .join("\n\n"),
  )
}

/**
 * What the person asks of their agent about a design whose next version is here. `beside`: the folder the
 * version before stayed in, where the new one could not take its place.
 */
export const designRemark = (
  round: number,
  { changedHere, beside }: { changedHere: boolean; beside?: string | undefined },
): string =>
  `Someone sent version ${round} of this design, and ${beside === undefined ? "I put it in place of the one before" : `it has a folder of its own: the one before stays in ${beside}`}.${changedHere ? " I had changed it here, and that version is kept." : ""} Bring the work in line with it, and ask me where it contradicts what we decided.`

/** What the person asks of their agent about it. */
export function returnedRemark(
  round: number,
  { document, changedHere }: { document?: string; changedHere: boolean },
): string {
  const follow =
    document === undefined ? "" : ` Then bring ${document} in line with what we take over.`
  const mine = changedHere
    ? " I had changed the page since I shared it, so a difference can also be my own newer one: that version is in History."
    : ""
  return `Someone sent this page back as version ${round}, and I put it in place. Check each change against our decisions and the code, and ask me where one contradicts them.${follow}${mine}`
}
