// A reviewer's answer goes into the task's folder and onto its pages. Antigravity and Codex link the files
// they name to where those lie on this computer: an address nobody else can open, long enough to push
// the finding itself out of a line.

const LOCAL = /\[([^\]\n]+)\]\((?:file:\/\/)?\/[^()\s]*?(?::(\d+)(?::\d+)?|#L(\d+)[^()\s]*)?\)/g

/** The text with each link to a local file as the name it had, and the line it pointed to. */
export const withoutLocalLinks = (text: string): string =>
  text.replace(LOCAL, (_, name: string, colon?: string, hash?: string) => {
    const line = colon ?? hash
    return line === undefined || /\d+\W*$/.test(name) ? name : `${name}:${line}`
  })
