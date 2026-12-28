// The files of a folder under the names they travel by, and what an address in one of them means.

import { posix } from "node:path"
import type { Bundle, SharedFile } from "./bundle.ts"
import { pathKey, travelName } from "./paths.ts"
import { type Reference, referencesIn } from "./references.ts"

export type Named = { file: SharedFile; name: string }

/** Every file that may travel, by the key its name has on a disk, under a name of its own. */
export function namedFiles(all: readonly SharedFile[]): Map<string, Named> {
  const named = new Map<string, Named>()
  const taken = new Set(all.map(({ path }) => pathKey(path)))
  for (const file of all) {
    let name = travelName(file.path)
    if (name === null) continue
    // In small letters it is still the same file, and stands in nobody's way.
    if (pathKey(name) !== pathKey(file.path)) {
      const { dir, name: stem, ext } = posix.parse(name)
      for (let count = 2; taken.has(pathKey(name)); count++)
        name = posix.join(dir, `${stem}-${count}${ext}`)
      taken.add(pathKey(name))
    }
    named.set(pathKey(file.path), { file, name })
  }
  return named
}

/** The part of an address that names a file, and what stands behind it. */
function fileIn(address: string): { path: string; rest: string } | null {
  const end = address.search(/[?#]/)
  const path = end === -1 ? address : address.slice(0, end)
  if (path === "" || /^(?:[a-z][a-z0-9+.-]*:|[\\/])/i.test(path)) return null
  try {
    const plain = decodeURIComponent(path).replaceAll("\\", "/")
    return { path: plain, rest: end === -1 ? "" : address.slice(end) }
  } catch {
    return null
  }
}

/** The file an address means: seen from the one that names it, or from the page a script runs in. */
export function meant(
  by: Named,
  { text, own }: Reference,
  named: Map<string, Named>,
): Named | null {
  const address = fileIn(text)
  if (address === null) return null
  const dirs = own ? [posix.dirname(by.file.path)] : [".", posix.dirname(by.file.path)]
  for (const dir of dirs) {
    const found = named.get(pathKey(posix.normalize(posix.join(dir, address.path))))
    if (found) return found
  }
  return null
}

/** `text` with every address of a file that has another name now. */
export function renamed(by: Named, text: string, named: Map<string, Named>): string {
  let at = 0
  let out = ""
  for (const reference of referencesIn(by.file.path, text)) {
    const to = meant(by, reference, named)
    const moved = to?.name !== to?.file.path || by.name !== by.file.path
    if (to === null || !moved || reference.from < at) continue
    const from = reference.own ? posix.dirname(by.name) : "."
    const path = posix.relative(from, to.name)
    const next = reference.text.startsWith(".") && !path.startsWith(".") ? `./${path}` : path
    out += text.slice(at, reference.from) + next + (fileIn(reference.text)?.rest ?? "")
    at = reference.to
  }
  return out + text.slice(at)
}

/** What names a page of the folder from outside its files, by the names the pages have now. */
export function underNewNames<
  Part extends Partial<Pick<Bundle, "entry" | "canvases" | "comments">>,
>(part: Part, pages: Readonly<Record<string, string>>): Part {
  const now = (page: string) => pages[page] ?? page
  const { entry, canvases, comments } = part
  return {
    ...part,
    ...(entry === undefined ? {} : { entry: now(entry) }),
    ...(canvases
      ? {
          canvases: canvases.map((file) => ({
            ...file,
            path: `${now(file.path.replace(/\.json$/, ""))}.json`,
          })),
        }
      : {}),
    ...(comments
      ? { comments: comments.map((each) => (each.page ? { ...each, page: now(each.page) } : each)) }
      : {}),
  }
}
