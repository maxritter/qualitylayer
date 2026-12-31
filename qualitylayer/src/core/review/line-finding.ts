// A finding on a line of the change: what it says, how it was settled, and the line its words cite.

/** `noted`: reported below what blocks, so nobody has to act on it. */
export type FindingState = "fixed" | "kept" | "open" | "noted"

export type FindingDisposition = {
  kind: "adopted" | "dismissed"
  /** Why it is not a problem: saved as a project lesson. */
  reason?: string
  at: number
}

export type LineFinding = {
  /** Stable across reads: the source and the reviewer's own number. */
  id: string
  /** Who found it, in the words the thread shows: "Security review", "Second opinion · Codex". */
  by: string
  file: string
  line: number
  what: string
  state: FindingState
  /** The build's reason for keeping it, when it kept it. */
  reason?: string
  disposition?: FindingDisposition
}

/** A file and line the text cites, as one of the changed files: `src/a.ts:12`, `a.ts#L12`, `a.ts line 12`. */
export function anchorIn(
  text: string,
  files: readonly string[],
): { file: string; line: number } | null {
  const cited = /(?<![\w@./-])([\w@./-]+\.[A-Za-z0-9]+)(?::(\d+)|#L(\d+)|,? line (\d+))/g
  for (const m of text.matchAll(cited)) {
    const path = (m[1] as string).replace(/^\.\//, "")
    const line = Number(m[2] ?? m[3] ?? m[4])
    // A bare name that two files share says neither: a finding on the wrong file is worse than none.
    const same = files.filter((f) => f.endsWith(`/${path}`))
    const file = files.includes(path) ? path : same.length === 1 ? same[0] : undefined
    if (file !== undefined && line > 0) return { file, line }
  }
  return null
}

export const clip = (text: string, max: number) =>
  text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text
