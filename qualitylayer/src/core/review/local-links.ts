// A reviewer's answer goes into the task's folder and onto its pages. Antigravity and Codex link the files
// they name to where those lie on this computer: an address nobody else can open, long enough to push
// the finding itself out of a line.

/** A code block, which stays as it is, or a link to a local file: its name and its address. */
const LOCAL =
  /```[\s\S]*?```|(?<![\w)\]])\[((?:[^[\]\n]|\[[^[\]\n]*\])+)\]\((?:file:\/\/)?(\/(?:[^()\s]|\([^()\s]*\))*)\)/g

const LINE = /:(\d+)(?::\d+)?$|#L(\d+)/
const NAMES_ITS_LINE = /(?::|\bL(?:ines? )?)\d[\d-]*\W*$/i

/** The text with each link to a local file as the name it had, and the line it pointed to. */
export const withoutLocalLinks = (text: string): string =>
  text.replace(LOCAL, (whole, name?: string, address = "") => {
    if (name === undefined) return whole
    const at = LINE.exec(address)
    const line = at?.[1] ?? at?.[2]
    return line === undefined || NAMES_ITS_LINE.test(name)
      ? name
      : name.replace(/`?$/, (tick) => `:${line}${tick}`)
  })
