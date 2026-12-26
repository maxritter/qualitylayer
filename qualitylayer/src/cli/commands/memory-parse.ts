// Argument parsing and query validation for `qualitylayer memory`.

import { ownValue } from "../../core/own-value.ts"
import { type MemoryQuery, type MemorySource, PERSONAL_PROJECT } from "../../memory-contracts.ts"

export const MEMORY_USAGE =
  "usage: qualitylayer memory overview | projects | list [--scope all|repo|you] [--sources changed] | search <text> [--scope all|repo|you] | context <text> | read <id> [--around 1..3] | pin|unpin <id> | reindex | store --title <text> --content <text> [--id <id> --revision <n>] [--kind decision|architecture|bugfix|pattern|discovery|preference] [--file <path>]… [--rests-on <task, decision n>] [--replaces <id>] [--about you] | confirm|retire|restore <id> [--reason <text>] | pause|resume | sessions on|off | tool <memory_search|memory_read|memory_save|memory_keep> [<json>] | mcp | share on|off | export | import | conflicts | move --from <project> --to <project> | reconcile <id> --revision <n> --candidate local|<fingerprint> | import-pilot <file>… [--query <text>] [--limit 1..100] [--cursor <token>]"

const VALUED = new Set([
  "title",
  "content",
  "kind",
  "query",
  "limit",
  "cursor",
  "source",
  "scope",
  "sources",
  "around",
  "replaces",
  "reason",
  "rests-on",
  "about",
  "id",
  "revision",
  "candidate",
  "from",
  "to",
])

/** Flags that may repeat; each value is kept. */
const REPEATED = new Set(["file"])

const ALLOWED_FLAGS: Record<string, readonly string[]> = {
  overview: [],
  projects: ["query", "cursor", "limit"],
  list: ["query", "cursor", "limit", "source", "scope", "sources"],
  search: ["query", "scope"],
  context: ["query"],
  reindex: [],
  read: ["around"],
  pin: [],
  unpin: [],
  confirm: ["reason"],
  retire: ["reason"],
  restore: ["reason"],
  store: ["title", "content", "kind", "replaces", "file", "rests-on", "about", "id", "revision"],
  share: [],
  sync: [],
  export: [],
  import: [],
  conflicts: [],
  move: ["from", "to"],
  reconcile: ["revision", "candidate"],
  "import-pilot": [],
  pause: [],
  resume: [],
  sessions: [],
  tool: [],
}

const NO_POSITIONAL_ACTIONS = new Set([
  "overview",
  "projects",
  "list",
  "pause",
  "resume",
  "sync",
  "export",
  "import",
  "reindex",
  "conflicts",
  "move",
])

export type ParsedMemoryArgs = {
  action: string
  rest: string[]
  flags: Record<string, string>
  lists: Record<string, string[]>
}

export function parseMemoryArgs(args: string[]): ParsedMemoryArgs {
  const positional: string[] = []
  const flags: Record<string, string> = {}
  const lists: Record<string, string[]> = {}
  for (let index = 0; index < args.length; index++) {
    const arg = args[index] as string
    if (!arg.startsWith("--")) {
      positional.push(arg)
      continue
    }
    const name = arg.slice(2)
    const value = args[++index]
    if (value === undefined || value.startsWith("--")) throw new Error(MEMORY_USAGE)
    if (REPEATED.has(name)) {
      lists[name] = [...(lists[name] ?? []), value]
      continue
    }
    if (!VALUED.has(name) || flags[name] !== undefined) throw new Error(MEMORY_USAGE)
    flags[name] = value
  }
  const [action, ...rest] = positional
  if (!action) throw new Error(MEMORY_USAGE)
  validateActionFlags(action, rest, flags, lists)
  return { action, rest, flags, lists }
}

function validateActionFlags(
  action: string,
  rest: string[],
  flags: Record<string, string>,
  lists: Record<string, string[]>,
): void {
  const allowed = ownValue(ALLOWED_FLAGS, action)
  const used = [...Object.keys(flags), ...Object.keys(lists)]
  if (!allowed || used.some((flag) => !allowed.includes(flag))) throw new Error(MEMORY_USAGE)
  if (NO_POSITIONAL_ACTIONS.has(action) && rest.length > 0) throw new Error(MEMORY_USAGE)
  if (["search", "context"].includes(action) && flags.query !== undefined && rest.length > 0)
    throw new Error("Use query words or --query, once.")
}

export function buildMemoryQuery(flags: Record<string, string>, project: string): MemoryQuery {
  const limit = flags.limit === undefined ? undefined : Number(flags.limit)
  if (limit !== undefined && (!Number.isInteger(limit) || limit < 1 || limit > 100))
    throw new Error("Memory page size must be 1–100.")
  if (
    flags.source !== undefined &&
    !["all", "task", "session", "pilot", "repository", "manual"].includes(flags.source)
  )
    throw new Error("Unknown memory source.")
  if (
    flags.scope !== undefined &&
    !["all", "repo", "you", "private", "project"].includes(flags.scope)
  )
    throw new Error("Unknown memory scope.")
  if (flags.sources !== undefined && flags.sources !== "changed")
    throw new Error("Use --sources changed.")
  // `you` lists the lessons about the person; `private` and `project` filter this repository's.
  const visibility =
    flags.scope === "private" || flags.scope === "project" ? flags.scope : undefined
  return {
    ...(flags.sources ? { sources: "changed" as const } : {}),
    project: flags.scope === "you" ? PERSONAL_PROJECT : project,
    query: flags.query,
    cursor: flags.cursor,
    limit,
    source: flags.source as MemorySource | "all" | undefined,
    scope: visibility,
  }
}

const TOOL_INPUT_MAX = 1024 * 1024

/** The tool arguments a plugin sends on standard input; a terminal has none to give. */
export async function readToolInput(): Promise<string> {
  if (process.stdin.isTTY) return ""
  const parts: Buffer[] = []
  let size = 0
  for await (const chunk of process.stdin) {
    size += chunk.length
    if (size > TOOL_INPUT_MAX) throw new Error("Tool arguments are too large.")
    parts.push(Buffer.from(chunk))
  }
  return Buffer.concat(parts).toString("utf8")
}
