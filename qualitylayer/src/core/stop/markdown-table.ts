// A table of a drawn page as Markdown. One without a heading row has no Markdown form: its rows
// become a list, which is also how the proof rows read in a pull request.

import { attrOf, type Element, isElement, readWithin } from "./markdown-nodes.ts"

type Cell = { text: string; head: boolean }

const spanOf = (cell: Element, name: string): number =>
  Math.min(50, Math.max(1, Number.parseInt(attrOf(cell, name) ?? "1", 10) || 1))

/** Puts a cell into the rows it reaches, from column `x` on; its words stand in the first one only. */
function place(cell: Element, said: Cell, reached: readonly Cell[][], x: number): number {
  const across = spanOf(cell, "colspan")
  for (const line of reached)
    for (let column = 0; column < across; column++)
      line[x + column] = column === 0 ? said : { text: "", head: said.head }
  return x + across
}

/** The table's rows with every spanned cell said again where it reaches. */
function gridOf(table: Element, say: (cell: Element) => string): Cell[][] {
  const rows = readWithin(table).filter((each) => each.tagName === "tr")
  const grid: Cell[][] = rows.map(() => [])
  for (const [y, row] of rows.entries()) {
    const line = grid[y] as Cell[]
    let x = 0
    for (const cell of row.childNodes) {
      if (!isElement(cell) || !/^t[dh]$/.test(cell.tagName)) continue
      while (line[x] !== undefined) x++
      const reached = grid.slice(y, y + spanOf(cell, "rowspan"))
      x = place(cell, { text: say(cell), head: cell.tagName === "th" }, reached, x)
    }
  }
  return grid.map((line) => Array.from(line, (cell) => cell ?? { text: "", head: false }))
}

const row = (texts: readonly string[]): string =>
  `| ${texts.map((text) => text.replaceAll("|", "\\|")).join(" | ")} |`

export function tableOf(table: Element, say: (cell: Element) => string): string {
  const [first, ...rest] = gridOf(table, say).filter((line) => line.some(({ text }) => text !== ""))
  if (first === undefined) return ""
  if (!first.every(({ head, text }) => head || text === ""))
    return [first, ...rest]
      .map((line) => `- ${line.flatMap(({ text }) => (text === "" ? [] : [text])).join(" · ")}`)
      .join("\n")
  const width = Math.max(first.length, ...rest.map((line) => line.length))
  const filled = (line: readonly Cell[]) =>
    Array.from({ length: width }, (_, at) => line[at]?.text ?? "")
  return [
    row(filled(first)),
    row(Array.from({ length: width }, () => "---")),
    ...rest.map((line) => row(filled(line))),
  ].join("\n")
}
