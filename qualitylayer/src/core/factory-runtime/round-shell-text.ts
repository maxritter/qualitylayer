// A command read character by character as a shell does, each with the place it came from.

export type Quote = "" | "'" | '"'
/** A character as the program gets it, where it stands in the command, and between which quotes. */
export type Read = { char: string; from: number; to: number; quote: Quote; ends: boolean }

const HOME = /^(?:~(?=\/|$)|\$HOME(?!\w)|\$\{HOME\})/
/** What may stand before a path within a word: `--dir=/repo`, `/a:/repo`, `sh -c "cd /repo"`. */
const OPENS = /[\s:=,;@()[\]{}|&<>'"`!]/

/** Whether a path may begin here. */
export const beginsPath = (read: readonly Read[], at: number): boolean => {
  const [flag, dash, before] = [read[at - 1], read[at - 2], read[at - 3]]
  const free = (each: Read | undefined) => !each || each.ends || OPENS.test(each.char)
  return free(flag) || (/[A-Za-z]/.test(flag?.char ?? "") && dash?.char === "-" && free(before))
}

/** What stands at a place: the characters it comes to and how long it is. */
function readAt(rest: string, quote: Quote, home: string, opens: boolean) {
  const named = HOME.exec(rest)?.[0]
  if (named && home && (opens || named !== "~")) return { text: home, length: named.length }
  const backslash = rest[0] === "\\" && rest.length > 1 && quote !== "'"
  if (backslash && (quote === "" || /["\\$`]/.test(rest[1] ?? "")))
    return { text: rest[1] ?? "", length: 2 }
  return { text: rest[0] ?? "", length: 1 }
}

/** The command as its program gets it, with the home folder filled in. */
export function readShell(command: string, home: string): Read[] {
  const read: Read[] = []
  let quote: Quote = ""
  for (let at = 0; at < command.length; ) {
    const char = command[at] ?? ""
    if (char === quote || (quote === "" && (char === "'" || char === '"'))) {
      quote = quote === "" ? (char as Quote) : ""
      at++
      continue
    }
    const opens = beginsPath([...read.slice(-3)], Math.min(read.length, 3))
    const { text, length } = readAt(command.slice(at), quote, home, opens)
    const ends = quote === "" && length === 1 && /[\s;|&()<>]/.test(char)
    for (const each of text) read.push({ char: each, from: at, to: at + length, quote, ends })
    at += length
  }
  return read
}
