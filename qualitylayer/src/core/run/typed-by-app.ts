// What QualityLayer itself put into a managed session: the prompt it started with and every message
// typed for it. The agent's own record shows both as the person's messages, so whoever reads that
// record for the person's words leaves these out. Only digests are kept.

import { createHash } from "node:crypto"
import { readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { ownWords } from "../task/prompt-words.ts"
import { runDir } from "./registry-io.ts"
import { listRuns } from "./registry-state.ts"

const KEPT = 1000

const pathOf = (home: string, run: string) => join(runDir(home, run), "typed-by-app.json")

const digest = (text: string): string =>
  createHash("sha256").update(ownWords(text, false).replace(/\s+/g, "")).digest("hex")

function read(home: string, run: string): string[] {
  try {
    const kept: unknown = JSON.parse(readFileSync(pathOf(home, run), "utf8"))
    return Array.isArray(kept) ? kept.filter((entry) => typeof entry === "string") : []
  } catch {
    return []
  }
}

/** Notes messages before they are typed. */
export function noteTyped(home: string, run: string, texts: readonly string[]): void {
  const kept = [...read(home, run), ...texts.map(digest)].slice(-KEPT)
  writeFileSync(pathOf(home, run), JSON.stringify([...new Set(kept)]), { mode: 0o600 })
}

/**
 * Whether QualityLayer typed exactly this message into the session, not the person: in any of its
 * runs, for the person may have gone on with it in a terminal of their own.
 */
export function typedByApp(home: string, session: string): (message: string) => boolean {
  const runs = listRuns(home).filter((run) => run.nativeSession === session)
  const kept = new Set(runs.flatMap((run) => read(home, run.id)))
  return (message) => kept.size > 0 && kept.has(digest(message))
}
