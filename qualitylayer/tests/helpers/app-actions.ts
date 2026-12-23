// Every action the App sends to its server that changes something: a call whose options name a method
// other than GET, found in the App's own source by the function it is made in. The source is formatted
// by Biome, so the function is the nearest named line above that is indented less.

import { readFileSync } from "node:fs"
import { join } from "node:path"

const UI = join(import.meta.dir, "..", "..", "src", "ui")
const WRITE = /(?<!=== |!== )"(?:POST|PUT|PATCH|DELETE)"/
const NAMED =
  /^\s*(?:export )?(?:default )?(?:async )?(?:function\*? |const |let )?([A-Za-z_$][\w$]*)\s*(?::(?!:)|=(?![=>])|\(|<)/
/** Lines that lead with a name and name no action: a call's own parts and control flow. */
const PARTS =
  /^(?:async|r|call|fetch|send|return|await|if|for|while|switch|catch|void|else|method|body|headers|signal|request|response|res|result|reply|init|options|answer|payload|data|url|path|useEffect|useCallback)$/

const indentOf = (line: string) => line.length - line.trimStart().length

function ownerOf(lines: readonly string[], at: number): string {
  let room = indentOf(lines[at] ?? "") + 1
  for (let index = at; index >= 0; index--) {
    const line = lines[index] ?? ""
    if (line.trim() === "" || indentOf(line) >= room) continue
    const name = NAMED.exec(line)?.[1]
    if (name !== undefined && !PARTS.test(name)) return name
    // `) =>` stands level with the name it belongs to.
    room = Math.max(1, indentOf(line)) + (/^\s*[)}\]]/.test(line) ? 1 : 0)
  }
  return "?"
}

/** `api-artifacts.ts keepArtifact`, sorted. */
export async function appActions(): Promise<string[]> {
  const found = new Set<string>()
  for await (const file of new Bun.Glob("**/*.{ts,tsx}").scan({ cwd: UI })) {
    if (file.startsWith("demo/")) continue
    const lines = readFileSync(join(UI, file), "utf8").split("\n")
    for (const [at, line] of lines.entries())
      if (WRITE.test(line)) found.add(`${file} ${ownerOf(lines, at)}`)
  }
  return [...found].sort()
}
