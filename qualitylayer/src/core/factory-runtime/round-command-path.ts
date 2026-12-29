// A command that names the checkout by its full path means the repository, and in a round that is the copy.

import { relative } from "node:path"

const escaped = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
/** As a shell reads it outside quotes. */
const unquoted = (path: string): string => path.replaceAll(" ", "\\ ")
const END = "(?![\\w.@+-])"
/** Matches a path where it ends: in `/repo` and `/repo/tools`, never in `/repo-old`. */
export const wholePath = (path: string): RegExp => new RegExp(`${escaped(path)}${END}`, "g")
const HOME = '(?:~|"\\$HOME"|\\$HOME|"\\$\\{HOME\\}"|\\$\\{HOME\\})'

const below = (folder: string, path: string): string | null => {
  const part = relative(folder, path)
  return part === "" || /^(?:\.\.|\/)/.test(part) ? null : part
}

const MARK = "\0"
/** Whether the place lies between quotes. */
function isQuoted(text: string, at: number): boolean {
  let open = ""
  for (const each of text.slice(0, at))
    if (open === "" ? /["']/.test(each) : each === open) open = open === "" ? each : ""
  return open !== ""
}

type Named = {
  /** The checkout and the home folder, each as given and behind any link. */
  checkouts: readonly string[]
  homes: readonly string[]
  copy: string
}

/** The command with every full path of the checkout, also one from the home folder, as the copy's. */
export function namingCopy({ checkouts, homes, copy }: Named, command: string): string {
  const flags = process.platform === "linux" ? "g" : "gi"
  // Marked first: the copy's own path may begin like the checkout's.
  const mark = (text: string, before: string, path: string) =>
    text.replace(
      new RegExp(`${before}(?:${escaped(path)}|${escaped(unquoted(path))})${END}`, flags),
      MARK,
    )
  let text = command
  for (const checkout of checkouts) {
    text = mark(text, "", checkout)
    for (const home of homes) {
      const part = below(home, checkout)
      if (part !== null) text = mark(text, `${HOME}/`, part)
    }
  }
  return text.replaceAll(MARK, (_, at: number) => (isQuoted(text, at) ? copy : unquoted(copy)))
}
