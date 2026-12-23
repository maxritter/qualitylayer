// A report is a GitHub issue the person opens in their own browser: the App and the command line
// only build the address of a prefilled new issue. QualityLayer sends nothing itself. Pure: no Node,
// no Bun, so the page builds the same address.

import { RELEASE_REPO } from "../update/notes.ts"
import { type Diagnostics, diagnosticRows } from "./words.ts"

/** The text of the body before encoding; encoding can make it many times longer. */
export const ISSUE_BODY_LIMIT = 6000

/** GitHub refuses a new-issue address much past 8,000 characters; the encoded address stays inside this. */
export const ISSUE_URL_LIMIT = 7500

/** GitHub's own limit on an issue title. */
const TITLE_LIMIT = 256

export const ISSUES_URL = `https://github.com/${RELEASE_REPO}/issues`

export type IssueDraft = {
  kind: "bug" | "idea"
  title: string
  description: string
  /** What the person saw before opening it; none from a place that has no page. */
  diagnostics?: Diagnostics
}

/** The details at the foot of the issue, one line a row, as the sheet shows them. */
function detailsBlock(diagnostics: Diagnostics): string {
  const rows = diagnosticRows(diagnostics).map((row) => `- ${row.label}: ${row.value}`)
  return `<details><summary>App and system</summary>\n\n${rows.join("\n")}\n\n</details>`
}

/** The first `count` characters (whole code points) and an ellipsis, or all of them. */
function cut(chars: string[], count: number): string {
  return count >= chars.length ? chars.join("") : `${chars.slice(0, count).join("").trimEnd()}…`
}

/** The largest count up to `most` that still fits, where a smaller one always fits too. */
function largestFitting(most: number, fits: (count: number) => boolean): number {
  let low = 0
  let high = most
  while (low < high) {
    const mid = Math.ceil((low + high) / 2)
    if (fits(mid)) low = mid
    else high = mid - 1
  }
  return low
}

/** The address of a new issue in the QualityLayer repository, filled with the draft. */
export function issueUrl(draft: IssueDraft): string {
  const details = draft.diagnostics === undefined ? "" : detailsBlock(draft.diagnostics)
  const room = ISSUE_BODY_LIMIT - (details === "" ? 0 : details.length + 2)
  const titleChars = Array.from(draft.title.trim())
  const textChars = Array.from(draft.description.trim())
  const address = (titleCount: number, textCount: number) => {
    const params = new URLSearchParams()
    const title = cut(titleChars, titleCount)
    const body = [cut(textChars, textCount), details].filter((part) => part !== "").join("\n\n")
    if (title !== "") params.set("title", title)
    if (body !== "") params.set("body", body)
    params.set("labels", draft.kind === "idea" ? "enhancement" : "bug")
    return `${ISSUES_URL}/new?${params.toString()}`
  }
  // Leave room for the ellipsis when the text is cut to the body limit.
  const longest = textChars.length > room ? Math.max(0, room - 1) : textChars.length
  const title = titleChars.length > TITLE_LIMIT ? TITLE_LIMIT - 1 : titleChars.length
  const fits = (titleCount: number, textCount: number) =>
    address(titleCount, textCount).length <= ISSUE_URL_LIMIT
  if (fits(title, longest)) return address(title, longest)
  // Shorten the text first; a title still too long then gives way as well.
  if (fits(title, 0))
    return address(
      title,
      largestFitting(longest, (count) => fits(title, count)),
    )
  return address(
    largestFitting(title, (count) => fits(count, 0)),
    0,
  )
}
