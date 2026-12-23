// The parts of a drawn page that lead to the code behind them: `data-ql-code="<path of a changed
// file>"`. A click opens that file in the App's Code, and Code leads back to the part.

import { attrOf, elementsOf } from "./splice.ts"

const ATTRIBUTE = "data-ql-code"

/** The files a page names, each once, as it writes them. */
export function codeNamed(html: string): string[] {
  if (!html.includes(ATTRIBUTE)) return []
  return [...new Set(elementsOf(html).flatMap((el) => attrOf(el, ATTRIBUTE)?.trim() ?? []))]
}
