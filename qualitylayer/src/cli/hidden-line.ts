// One line typed on a terminal that is never shown and never in the shell's history: a key.

const ENTER = new Set(["\r", "\n"])
const ESCAPE = "\u001b"
const LEAVE = new Set(["\u0003", "\u0004", ESCAPE])
const BACK = new Set(["\u007f", "\b"])
const PASTE_MARKS = [`${ESCAPE}[200~`, `${ESCAPE}[201~`]

/** `end`: the line is finished, or the person left it with Escape, Ctrl-C or Ctrl-D. */
export type Typed = { line: string; end?: "enter" | "leave" }

/** The line after one more piece of what the terminal sent: a key press, or a paste in one go. */
export function typedAfter(line: string, sent: string): Typed {
  const text = PASTE_MARKS.reduce((left, mark) => left.replaceAll(mark, ""), sent)
  // An arrow or another key that sends several characters is no part of a key.
  if (text.length > 1 && text.startsWith(ESCAPE)) return { line }
  const chars = [...text]
  const last = chars.findIndex((char) => ENTER.has(char) || LEAVE.has(char))
  const typed = (last < 0 ? chars : chars.slice(0, last)).reduce(
    (before, char) => (BACK.has(char) ? before.slice(0, -1) : before + char),
    line,
  )
  if (last < 0) return { line: typed }
  return { line: typed, end: ENTER.has(chars[last] ?? "") ? "enter" : "leave" }
}

/** What is typed after `prompt`; null when the person leaves. */
export function hiddenLine(prompt: string): Promise<string | null> {
  const { stdin, stderr } = process
  stderr.write(prompt)
  stdin.setRawMode(true)
  stdin.resume()
  return new Promise((resolve) => {
    let line = ""
    const read = (chunk: Buffer) => {
      const typed = typedAfter(line, chunk.toString("utf8"))
      line = typed.line
      if (typed.end === undefined) return
      stdin.off("data", read)
      stdin.setRawMode(false)
      stdin.pause()
      stderr.write("\n")
      resolve(typed.end === "enter" ? line : null)
    }
    stdin.on("data", read)
  })
}
