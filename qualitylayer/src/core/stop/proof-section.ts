// "How it was proven" on a drawn page. An empty `<section data-ql-proof>` says where the rows belong;
// QualityLayer writes heading and rows from its own records, on a copy, each time the page is shown or
// exported. What the agent typed there is never shown, and before the build the section stays empty. A
// page's own script could still repaint the rows, so in the App they and the facts line stand outside
// the page, and an approval rests on those.

import { holds, PROOF_HEADING } from "../proof-words.ts"
import { attrOf, type Element, elementsOf, escapeHtml, splice } from "./splice.ts"
import type { ProofRow } from "./types.ts"

/** An empty section keeps the page's own spacing from showing where no rows stand. */
const NO_ROWS = "<style>[data-ql-proof]:empty{display:none!important}</style>"

/** A page whose section stays empty, without the gap it would leave. */
export const withoutProofGap = (html: string): string =>
  /\sdata-ql-proof[\s=>]/.test(html) ? `${html}${NO_ROWS}` : html

/** The page as its agent leaves it: no rows, and nothing that was added because there are none. */
export const withoutProof = (html: string): string =>
  fillProofSection(html.replaceAll(NO_ROWS, ""), [])

/**
 * The page's own type and table styles win over these (`:where` weighs nothing). Only its
 * column widths do not: they are made for its own tables. The colours mix with
 * the page's text colour, so they read on a light and on a dark page alike.
 */
const STYLE = `<style>:where([data-ql-proof] summary){cursor:pointer}:where(.ql-proof){width:100%;border-collapse:collapse}:where(.ql-proof td){padding:10px 0;text-align:left;vertical-align:top;border-bottom:1px solid color-mix(in srgb,currentColor 14%,transparent)}:where(.ql-proof tr){break-inside:avoid}:where(.ql-proof small){display:block;margin-top:2px;font-weight:400;opacity:.72}:where(.ql-proof td:last-child){padding-left:24px;white-space:nowrap;text-align:right}.ql-proof td{width:auto!important}.ql-proof [data-ql-proof-state=proven] td:last-child,.ql-proof [data-ql-proof-state=confirmed] td:last-child{color:color-mix(in oklab,#2b9a66 65%,currentColor)}.ql-proof [data-ql-proof-state=failed] td:last-child,.ql-proof [data-ql-proof-state=not-run] td:last-child{color:color-mix(in oklab,#d13438 70%,currentColor)}</style>`

const MARK: Partial<Record<ProofRow["state"], string>> = {
  proven: "✓ ",
  confirmed: "✓ ",
  failed: "✗ ",
}

function rowHtml(row: ProofRow): string {
  const otherwise =
    row.otherwise === undefined ? "" : ` <small>${escapeHtml(row.otherwise)}</small>`
  const result = `${MARK[row.state] ?? ""}${row.words}`
  return `<tr data-ql-proof="${row.point}" data-ql-proof-state="${row.state}"><td>${escapeHtml(row.title)}${otherwise}</td><td>${escapeHtml(result)}</td></tr>`
}

const table = (rows: readonly ProofRow[]): string =>
  `<table class="ql-proof"><tbody>${rows.map(rowHtml).join("")}</tbody></table>`

/** The facts, then the results that are open; those that hold are folded, the reader agreed to them before. */
function body(rows: readonly ProofRow[], facts: string): string {
  if (rows.length === 0 && facts === "") return ""
  const [held, open] = [rows.filter(holds), rows.filter((row) => !holds(row))]
  return [
    rows.length === 0 ? "" : STYLE,
    `<h2>${PROOF_HEADING}</h2>`,
    facts === "" ? "" : `<p>${escapeHtml(facts).replace(/`([^`]+)`/g, "<code>$1</code>")}</p>`,
    open.length === 0 ? "" : table(open),
    held.length === 0
      ? ""
      : `<details><summary>What was proven (${held.length})</summary>${table(held)}</details>`,
  ].join("")
}

/** An id and a label let the App jump to the section and keep a comment on it; the agent's own win. */
const namesOf = (section: Element): string =>
  [
    attrOf(section, "id") === undefined ? ' id="ql-proof"' : "",
    attrOf(section, "data-screen-label") === undefined
      ? ` data-screen-label="${PROOF_HEADING}"`
      : "",
  ].join("")

/** A section with `written` in it, named; one that stays empty keeps the agent's own tag. */
function sectionHtml(html: string, section: Element, written: string): string {
  const at = section.sourceCodeLocation?.startTag
  if (!at) return ""
  const tag = html.slice(at.startOffset, at.endOffset)
  const open = tag.slice(0, tag.endsWith("/>") ? -2 : -1).trimEnd()
  return `${open}${written === "" ? "" : namesOf(section)}>${written}</${section.tagName}>`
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
 * rows (before the build, or no Done means) nothing is added to the page.
 */
export function fillProofSection(html: string, rows: readonly ProofRow[], facts = ""): string {
  const elements = elementsOf(html)
  // A row carries the attribute too, with its point's number.
  const sections = elements.filter((element) => {
    const value = attrOf(element, "data-ql-proof")
    return value !== undefined && !/^\d+$/.test(value)
  })
  const written = body(rows, facts)
  if (sections.length === 0)
    return written === ""
      ? html
      : splice(html, [
          {
            from: endOfPage(html, elements),
            to: endOfPage(html, elements),
            text: `<section data-ql-proof id="ql-proof" data-screen-label="${PROOF_HEADING}">${written}</section>`,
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
          text: sectionHtml(html, section, index === 0 ? written : ""),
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
