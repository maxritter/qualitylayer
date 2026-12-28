// What a page shows in words, for the question whether something is still on it. A page is read once,
// in one pass, however deep it nests.

import { type DefaultTreeAdapterTypes as Html, parse } from "parse5"

/** Attributes a reader meets as words, and those that name a part. */
const SAID = new Set(["alt", "aria-label", "value", "placeholder", "title", "data-screen-label"])
const NAMES = new Set(["id", "data-testid", "class"])

/** Letters and digits alone: a passage selected on a page has other spaces and marks than its source. */
const flat = (text: string) => text.replace(/[^\p{L}\p{N}]+/gu, "").toLowerCase()

export type PageWords = {
  /** Its text and what stands for text, each attribute apart from the rest. */
  words: string
  names: ReadonlySet<string>
  /** What its scripts draw it from. */
  scripts: string
}

type Pieces = { text: string[]; said: string[]; scripts: string[]; names: Set<string> }

function readAttributes({ attrs }: Html.Element, into: Pieces): void {
  for (const { name, value } of attrs) {
    if (SAID.has(name)) into.said.push(flat(value))
    if (NAMES.has(name)) for (const each of value.split(/\s+/)) into.names.add(each)
  }
}

/** Letters a script writes as `\u00e9` or `\xe9`, as they are read. */
const unescaped = (code: string): string =>
  code.replace(/\\u([0-9a-f]{4})|\\x([0-9a-f]{2})/gi, (_, four?: string, two?: string) =>
    String.fromCharCode(Number.parseInt(four ?? two ?? "", 16)),
  )

export function pageWords(html: string): PageWords {
  const into: Pieces = { text: [], said: [], scripts: [], names: new Set() }
  const open: Html.Node[] = [parse(html)]
  for (let node = open.pop(); node !== undefined; node = open.pop()) {
    if (node.nodeName === "#text") {
      const { value, parentNode } = node as Html.TextNode
      const within = parentNode?.nodeName
      if (within === "script") into.scripts.push(value)
      else if (within !== "style") into.text.push(value)
    }
    if ("attrs" in node) readAttributes(node, into)
    if ("content" in node) open.push(node.content)
    if ("childNodes" in node)
      for (let at = node.childNodes.length - 1; at >= 0; at--)
        open.push(node.childNodes[at] as Html.Node)
  }
  return {
    // A line end is no letter or digit, so no passage reaches from one piece into the next.
    words: [flat(into.text.join("")), ...into.said].join("\n"),
    names: into.names,
    scripts: unescaped(into.scripts.join("\n")).toLowerCase(),
  }
}

/** Markdown as it is read: the address of a link is no word of its text. */
export const documentWords = (markdown: string): PageWords => ({
  words: flat(markdown.replace(/\]\([^)\n]{0,2000}\)/g, "]")),
  names: new Set(),
  scripts: "",
})

/** How far apart the words of one passage may stand in the script that draws it. */
const REACH = 4000
const TRIES = 200

/** A page its scripts draw holds a passage in pieces: all its words, in their order and close together. */
function drawnBy(scripts: string, said: string): boolean {
  const [first, ...rest] = said.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []
  if (first === undefined) return false
  let from = scripts.indexOf(first)
  for (let tries = 0; from !== -1 && tries < TRIES; tries++) {
    const near = scripts.slice(from, from + REACH)
    let at = first.length
    const all = rest.every((word) => {
      const found = near.indexOf(word, at)
      at = found + word.length
      return found !== -1
    })
    if (all) return true
    from = scripts.indexOf(first, from + 1)
  }
  return false
}

/** Whether the page still shows all of these words. Words without a letter or digit say nothing to lose. */
export function shows({ words, scripts }: PageWords, said: string): boolean {
  const wanted = flat(said)
  return wanted === "" || words.includes(wanted) || drawnBy(scripts, said)
}
