// A command that names the checkout by its full path means the repository, and in a round that is the copy.
// The command is read as a shell reads it, so quotes, backslashes and the home folder hide no path.

import { posix } from "node:path"
import { beginsPath, type Quote, type Read, readShell } from "./round-shell-text.ts"

const escaped = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
/** Matches a path of its own: `/repo` and `/repo/tools`, never `/repo-old` or `/backup/repo`. */
export const wholePath = (path: string, flags = "g"): RegExp =>
  new RegExp(`(?<![\\w.@+-])${escaped(path)}(?![\\w.@+-])`, flags)

/** A path without `//`, `/./`, `x/..`, and without the backslashes of a command inside quotes. */
const plain = (path: string): string => {
  const now = posix.normalize(path.replace(/\\(?=.)/g, ""))
  return now.length > 1 ? now.replace(/\/$/, "") : now
}

const anyCase = process.platform !== "linux"
/** A name as the disk compares it: a Mac takes both forms of an accent, and any case, for the same. */
const known = (path: string): string => (anyCase ? path.normalize("NFC").toLowerCase() : path)

const LONGEST = 1024
const textOf = (read: readonly Read[], from: number, to: number) =>
  read
    .slice(from, to)
    .map(({ char }) => char)
    .join("")

/** Where the checkout's path that begins here ends; null when none does. */
function endOf(read: readonly Read[], start: number, checkouts: readonly string[]): number | null {
  const whole = start === 0 || read[start - 1]?.ends === true
  let [path, found] = ["", 0]
  for (let at = start; at <= read.length && at - start < LONGEST; at++) {
    const next = read[at]
    // `"/my repo"` may be a name that goes on after a space: then it is another folder.
    const goesOn = whole && next !== undefined && !next.ends && !/[/:,;"'`)\\]/.test(next.char)
    const isName =
      /[\p{L}\p{M}\p{N}_.@+-]/u.test(next?.char ?? "") || next?.from === read[at - 1]?.from
    // What follows the path stays: `cp -R /repo/. there` copies what the folder holds.
    const said = found > 0 && /\/\.?$/.test(path)
    if (!isName && !goesOn && !said && checkouts.includes(known(plain(path)))) found = at
    if (next === undefined || next.ends) break
    path += next.char
  }
  if (found === 0) return null
  let stop = found
  while (read[stop]?.ends === false && !/[\s:,;"'`|&()<>]/.test(read[stop]?.char ?? "")) stop++
  const leads = known(plain(textOf(read, start, stop)))
  // `/repo/../other` leaves it again.
  return checkouts.some((each) => leads === each || leads.startsWith(`${each}/`)) ? found : null
}

const bare = (path: string): string => path.replace(/[^\w./@+:,-]/g, "\\$&")
const WITHIN: Record<Quote, (path: string) => string> = {
  "": bare,
  '"': (path) => path.replace(/["\\$`]/g, "\\$&"),
  "'": (path) => path.replaceAll("'", "'\\''"),
}

/** The copy's path in place of what began in one kind of quotes and ended in another. */
const written = (copy: string, first: Quote, last: Quote): string =>
  first === last ? WITHIN[first](copy) : `${first}${bare(copy)}${last}`

type Named = {
  /** The checkout, as given and behind any link. */
  checkouts: readonly string[]
  home: string
  copy: string
}

function inText({ checkouts, home, copy }: Named, text: string, shell: boolean): string {
  const read: Read[] = shell
    ? readShell(text, home)
    : [...text].map((char, at) => ({ char, from: at, to: at + 1, quote: "", ends: false }))
  const names = checkouts.map(known)
  let [now, done] = ["", 0]
  for (let at = 0; at < read.length; at++) {
    const first = read[at]
    const end = first?.char === "/" && beginsPath(read, at) ? endOf(read, at, names) : null
    const last = end === null ? undefined : read[end - 1]
    if (!first || end === null || !last) continue
    now += text.slice(done, first.from) + (shell ? written(copy, first.quote, last.quote) : copy)
    done = last.to
    at = end - 1
  }
  return now + text.slice(done)
}

/**
 * The program and words a command starts with, the checkout's full path as the copy's: in the last word,
 * which a shell reads, or in each where no shell does.
 */
export function namingCopy(named: Named, words: readonly string[], shell: boolean): string[] {
  const { checkouts, copy } = named
  if (process.platform === "win32")
    return words.map((word) =>
      checkouts.reduce((now, each) => now.replace(wholePath(each, "gi"), () => copy), word),
    )
  return words.map((word, at) =>
    shell && at < words.length - 1 ? word : inText(named, word, shell),
  )
}
