/** The numbered stage lines of a *Checks* text (`1. Name · result`), as a reader sees them. */
export function parseStages(markdown: string): { n: number; name: string; detail: string }[] {
  return markdown.split(/\r?\n/).flatMap((line) => {
    const found = /^(\d+)\.\s+(.+?)\s+·\s+(.*)$/.exec(line.trim())
    return found === null
      ? []
      : [{ n: Number(found[1]), name: found[2] ?? "", detail: found[3] ?? "" }]
  })
}
