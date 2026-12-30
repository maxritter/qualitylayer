// Whether a file of a change plainly names another file: its path or module name where a line imports,
// requires or includes something. A text search that reads no language: what it finds is a use, and what
// it does not find says nothing.

import { join, posix } from "node:path"
import type { Ctx } from "../../ctx.ts"

const LINE =
  /^\s*(?:import|from|export|(?:pub(?:\([^)]*\))?\s+)?(?:use|mod)|#\s*include|include|require\w*|source|\.|load|@import|@use|@forward)\b|^\s*\.\s|\}\s*from\s|\b(?:import|require\w*|include\w*)\s*\(/
/** A line of a Go import block. */
const GO_LINE = /^\s*(?:[\w.]+\s+)?"[^"\s]+"\s*$/
const NAME = /[\w@~.$/\\:-]+/g
const SCRIPT = new Set(["js", "jsx", "mjs", "cjs", "ts", "tsx", "mts", "cts"])
const READ_MAX = 1_000_000

const extOf = (path: string): string => /[^/.]\.(\w+)$/.exec(path)?.[1] ?? ""
const bare = (path: string): string => path.replace(/(?<=[^/.])\.\w+$/, "")
/** The name a folder is imported by stands for its index file. */
const module = (path: string): string => bare(path).replace(/\/(?:index|__init__|mod)$/, "")
const sameKind = (named: string, path: string): boolean =>
  named === path || (SCRIPT.has(named) && SCRIPT.has(path))

/** `app.auth.login` and `crate::auth::login::check` as paths; a relative name from its own file. */
function pathsOf(name: string, from: string): string[] {
  const at = posix.dirname(from)
  if (name.includes("::")) {
    const parts = name.replace(/^(?:crate|self|super)::/, "").split("::")
    return parts.map((_, n) => parts.slice(0, n + 1).join("/"))
  }
  const path = name.replaceAll("\\", "/")
  if (/^\.\.?\//.test(path)) return [posix.join(at, path)]
  const dots = extOf(from) === "py" ? /^\.+/.exec(path)?.[0].length : undefined
  if (dots) return [posix.join(at, "../".repeat(dots - 1), path.slice(dots).replaceAll(".", "/"))]
  if (path.includes("/")) return [path.replace(/^(?:[@~]\/|\/)/, ""), path.replace(/^@[^/]+\//, "")]
  return [path, path.replaceAll(".", "/")]
}

/** The names in a line, each up to its last letter or digit. */
const namesIn = (line: string): string[] =>
  (line.match(NAME) ?? []).flatMap((run) => {
    let end = run.length
    while (end > 0 && !/\w/.test(run.charAt(end - 1))) end--
    return end === 0 ? [] : [run.slice(0, end)]
  })

/** The same path, or the end of it from a folder on. */
const endsAs = (whole: string, found: string): boolean =>
  whole === found || (found.includes("/") && whole.endsWith(`/${found}`))

/** Every way a path in an import line stands for `path`. */
function standsFor(path: string): (found: string, single: boolean) => boolean {
  const go = extOf(path) === "go"
  // Go imports the folder; every other language the file.
  const wanted = go ? posix.dirname(path) : module(path)
  return (found, single) =>
    [
      endsAs(path, found),
      endsAs(wanted, found),
      found === posix.basename(path),
      sameKind(extOf(found), extOf(path)) && endsAs(wanted, module(found)) && found.includes("/"),
      go && found.endsWith(`/${wanted}`),
      single && found === posix.basename(wanted),
    ].includes(true)
}

function named(line: string, from: string, path: string): boolean {
  // `mod login;`, and Python's `from . import login`, name a file beside them by one word.
  const single =
    extOf(from) === extOf(path) && (extOf(path) === "py" || /^\s*(?:pub\S*\s+)?mod\s/.test(line))
  const stands = standsFor(path)
  return namesIn(line).some((name) => pathsOf(name, from).some((found) => stands(found, single)))
}

/** The first of `files` that names `path`; null where none plainly does. */
export async function usedBy(
  ctx: Ctx,
  root: string,
  path: string,
  files: readonly string[],
): Promise<string | null> {
  for (const file of files) {
    if (file === path) continue
    const text = await ctx.fs.readFile(join(root, file)).catch(() => "")
    if (text.length > READ_MAX) continue
    const names = (line: string) =>
      (LINE.test(line) || (extOf(file) === "go" && GO_LINE.test(line))) && named(line, file, path)
    if (text.split("\n").some(names)) return file
  }
  return null
}
