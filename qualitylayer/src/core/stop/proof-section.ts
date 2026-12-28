// "How we prove it" and "How it was proven" on a drawn page. The agent leaves one empty
// `<section data-ql-proof>` where the rows belong; QualityLayer writes heading and rows from the
// Plan's Done means and its own records, on a copy, each time the page is shown or exported. What
// the agent typed there is never shown. A page's own script could still repaint the rows, so in the App
// they and the facts line stand outside the page, and an approval rests on those.

import { agreedResults } from "./proof-count.ts"
import { attrOf, type Element, elementsOf, escapeHtml, splice } from "./splice.ts"
import type { ProofRow } from "./types.ts"

/** `planned`: what will prove each result. `result`: what came of it. */
export type ProofMode = "planned" | "result"

export const PROOF_HEADING: Record<ProofMode, string> = {
  planned: "How we prove it",
  result: "How it was proven",
}

/**
 * The page's own type and table styles win over these (`:where` weighs nothing). Only its
 * column widths do not: they are made for its own tables. The colours mix with
 * the page's text colour, so they read on a light and on a dark page alike.
 */
const STYLE = `<style>:where(.ql-proof){width:100%;border-collapse:collapse}:where(.ql-proof td){padding:10px 0;text-align:left;vertical-align:top;border-bottom:1px solid color-mix(in srgb,currentColor 14%,transparent)}:where(.ql-proof tr){break-inside:avoid}:where(.ql-proof small){display:block;margin-top:2px;font-weight:400;opacity:.72}:where(.ql-proof td:last-child){padding-left:24px;white-space:nowrap;text-align:right}.ql-proof td{width:auto!important}.ql-proof [data-ql-proof-state=proven] td:last-child,.ql-proof [data-ql-proof-state=confirmed] td:last-child{color:color-mix(in oklab,#2b9a66 65%,currentColor)}.ql-proof [data-ql-proof-state=failed] td:last-child,.ql-proof [data-ql-proof-state=not-run] td:last-child{color:color-mix(in oklab,#d13438 70%,currentColor)}</style>`

const MARK: Partial<Record<ProofRow["state"], string>> = {
  proven: "✓ ",
  confirmed: "✓ ",
  failed: "✗ ",
}

function rowHtml(row: ProofRow, mode: ProofMode): string {
  const otherwise =
    mode === "result" && row.otherwise !== undefined
      ? `<small>${escapeHtml(row.otherwise)}</small>`
      : ""
  const result = mode === "planned" ? row.label : `${MARK[row.state] ?? ""}${row.words}`
  return `<tr data-ql-proof="${row.point}" data-ql-proof-state="${row.state}"><td>${escapeHtml(row.title)}${otherwise}</td><td>${escapeHtml(result)}</td></tr>`
}

/** A plan has nothing to qualify yet; over results the facts say what the ticks alone would hide. */
const factsLine = (mode: ProofMode, facts: string): string =>
  mode === "planned" || facts === "" ? "" : `<p>${escapeHtml(facts)}</p>`

const body = (rows: readonly ProofRow[], mode: ProofMode, facts: string): string =>
  rows.length === 0
    ? ""
    : `${STYLE}${headed(
        `<h2>${PROOF_HEADING[mode]}</h2>`,
        `${factsLine(mode, facts)}<table class="ql-proof"><tbody>${rows
          .map((row) => rowHtml(row, mode))
          .join("")}</tbody></table>`,
        mode === "planned" ? rows.length : null,
      )}`

/** Before the build the rows are the agreement's, one click away: the page tells its story without them. */
const headed = (heading: string, content: string, folded: number | null): string =>
  folded === null
    ? `${heading}${content}`
    : `${heading}<details><summary>${agreedResults(folded)}</summary>${content}</details>`

/** An id and a label let the App jump to the section and keep a comment on it; the agent's own win. */
function startTag(html: string, section: Element, heading: string): string {
  const at = section.sourceCodeLocation?.startTag
  if (!at) return ""
  const extra = [
    attrOf(section, "id") === undefined ? ' id="ql-proof"' : "",
    attrOf(section, "data-screen-label") === undefined ? ` data-screen-label="${heading}"` : "",
  ].join("")
  const tag = html.slice(at.startOffset, at.endOffset)
  return `${tag.slice(0, tag.endsWith("/>") ? -2 : -1).trimEnd()}${extra}>`
}

/** Where a section the agent left out goes: the end of `<main>`, else of `<body>`. */
function endOfPage(html: string, elements: readonly Element[]): number {
  for (const name of ["main", "body", "html"]) {
    const end = elements.find((element) => element.tagName === name)?.sourceCodeLocation?.endTag
    if (end) return end.startOffset
  }
  return html.length
}

/**
 * The page with its proof section filled: the facts line (`StopFacts.words`), then the rows. Without
 * rows (no Done means) nothing is added to the page.
 */
export function fillProofSection(
  html: string,
  rows: readonly ProofRow[],
  mode: ProofMode,
  facts = "",
): string {
  const elements = elementsOf(html)
  // A row carries the attribute too, with its point's number.
  const sections = elements.filter((element) => {
    const value = attrOf(element, "data-ql-proof")
    return value !== undefined && !/^\d+$/.test(value)
  })
  const written = body(rows, mode, facts)
  if (sections.length === 0)
    return written === ""
      ? html
      : splice(html, [
          {
            from: endOfPage(html, elements),
            to: endOfPage(html, elements),
            text: `<section data-ql-proof id="ql-proof" data-screen-label="${PROOF_HEADING[mode]}">${written}</section>`,
          },
        ])
  const outer = sections.filter(
    (section) => !sections.some((other) => other !== section && contains(other, section)),
  )
  return splice(
    html,
    outer.flatMap((section, index) => {
      const at = section.sourceCodeLocation
      if (!at?.startTag) return []
      return [
        {
          from: at.startTag.startOffset,
          to: at.endOffset,
          text: `${startTag(html, section, PROOF_HEADING[mode])}${index === 0 ? written : ""}</${section.tagName}>`,
        },
      ]
    }),
  )
}

function contains(outer: Element, inner: Element): boolean {
  const a = outer.sourceCodeLocation
  const b = inner.sourceCodeLocation
  return !!a && !!b && a.startOffset < b.startOffset && b.endOffset <= a.endOffset
}
