// References inside a drawn page that point at nothing: an icon taken from a `<symbol>` list by a name
// the list lacks, an arrowhead, a gradient or a clip that was never defined. The browser draws nothing
// there and raises no error, so only a look at the finished page's own ids can tell.

import { type DefaultTreeAdapterTypes as Html, parse } from "parse5"

type Finding = { rule: string; message: string }

/** What an element is drawn from by name, as an attribute or in its own style. */
const DRAWN_FROM = new Set([
  "clip-path",
  "fill",
  "filter",
  "marker",
  "marker-end",
  "marker-mid",
  "marker-start",
  "mask",
  "stroke",
  "style",
])

const LOCAL_URL = /url\(\s*(["']?)#([^"')\s]+)\1\s*\)/g

function named(raw: string): string {
  try {
    return decodeURIComponent(raw)
  } catch {
    return raw
  }
}

function referencesOf(element: Html.Element): string[] {
  return element.attrs.flatMap(({ name, value }) => {
    // Both spellings, `href` and `xlink:href`, read as `href`.
    if (element.tagName === "use" && name === "href")
      return /^#./.test(value.trim()) ? [named(value.trim().slice(1))] : []
    if (!DRAWN_FROM.has(name)) return []
    return [...value.matchAll(LOCAL_URL)].map((match) => named(match[2] ?? ""))
  })
}

/**
 * One finding for each name a page draws from that no element carries. Pass the page as it drew itself:
 * a script may add its icons. A link to a part of the page (`<a href="#part">`) draws nothing from it.
 */
export function missingTargets(rendered: string): Finding[] {
  const ids = new Set<string>()
  const used = new Map<string, number>()
  const visit = (parent: Html.ParentNode) => {
    for (const node of parent.childNodes) {
      if (!("tagName" in node)) continue
      const id = node.attrs.find((attr) => attr.name === "id")?.value
      if (id) ids.add(id)
      for (const name of referencesOf(node)) used.set(name, (used.get(name) ?? 0) + 1)
      visit(node)
    }
  }
  visit(parse(rendered))
  return [...used]
    .filter(([name]) => !ids.has(name))
    .map(([name, times]) => ({
      rule: "missing-target",
      message: `#${name} is used ${times === 1 ? "once" : `${times} times`}, but nothing on the page has that id, so it draws nothing. Add an element with that id, or point to one that exists.`,
    }))
}
