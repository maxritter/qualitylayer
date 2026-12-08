// The agents whose usage is counted (usage.ts): where each one's transcripts are, and how they are
// read (usage-parsers.ts).

import { dirname, join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import type { NativeAgent } from "../agents/ids.ts"
import type { roots } from "../install/agent-settings.ts"
import type { Call } from "./transcripts.ts"
import { codexFiles } from "./usage-codex.ts"
import { copilotFiles, copilotParser } from "./usage-copilot.ts"
import { cursorUsageFiles, cursorUsageParser } from "./usage-cursor.ts"
import type { Candidates } from "./usage-files.ts"
import { type Candidate, FILES_MAX, listed, transcriptsIn } from "./usage-files.ts"
import {
  antigravityUsageFiles,
  antigravityUsageParser,
  grokUsageFiles,
  grokUsageParser,
} from "./usage-native.ts"
import { opencodeCalls, opencodeCandidates } from "./usage-opencode.ts"
import { type ChunkParser, claudeParser, codexParser, piParser } from "./usage-parsers.ts"

export type AgentFolders = NonNullable<ReturnType<typeof roots>>

export type Source = {
  agent: NativeAgent
  /** The transcript files changed since `since`. */
  files(ctx: Ctx, base: string, since: number): Promise<Candidates>
  /** The agent's own folder, where its transcripts are found. */
  folder(dirs: AgentFolders): string
  /** The calls in a file's text, one chunk of whole lines at a time. */
  parse(): ChunkParser
  /** For an agent that keeps its calls elsewhere than in a file (a database): the calls of one candidate. */
  read?(ctx: Ctx, file: Candidate): Call[]
  /** A call's id is the same in every file that repeats it (otherwise it is only unique in its file). */
  sharedIds: boolean
}

async function claudeFiles(ctx: Ctx, base: string, since: number): Promise<Candidate[]> {
  const found: Candidate[] = []
  const projects = join(base, "projects")
  for (const project of await listed(ctx, projects)) {
    if (project.kind !== "directory") continue
    const dir = join(projects, project.name)
    found.push(...(await transcriptsIn(ctx, dir, since)))
    // A session's subagents have their own transcripts beside it.
    for (const session of await listed(ctx, dir))
      if (session.kind === "directory")
        found.push(...(await transcriptsIn(ctx, join(dir, session.name, "subagents"), since)))
    if (found.length >= FILES_MAX) break
  }
  return found
}

async function piFiles(ctx: Ctx, base: string, since: number): Promise<Candidate[]> {
  const sessions = join(base, "sessions")
  const found: Candidate[] = []
  for (const folder of await listed(ctx, sessions))
    if (folder.kind === "directory")
      found.push(...(await transcriptsIn(ctx, join(sessions, folder.name), since)))
  return found.slice(0, FILES_MAX)
}

async function ompFiles(ctx: Ctx, base: string, since: number): Promise<Candidate[]> {
  const dirs = [base, dirname(base)]
  const seen = new Set<string>()
  const found: Candidate[] = []
  for (const root of dirs) {
    for (const item of await piFiles(ctx, root, since)) {
      if (seen.has(item.path)) continue
      seen.add(item.path)
      found.push(item)
      if (found.length >= FILES_MAX) return found
    }
  }
  return found
}

/** The agents whose usage is counted, each with where its transcripts are and how they are read. */
export const SOURCES: Source[] = [
  {
    agent: "claude-code",
    folder: (dirs) => dirs.claude,
    files: claudeFiles,
    parse: claudeParser,
    sharedIds: true,
  },
  {
    agent: "antigravity",
    folder: (dirs) => dirs.antigravity,
    files: antigravityUsageFiles,
    parse: antigravityUsageParser,
    sharedIds: false,
  },
  {
    agent: "codex",
    folder: (dirs) => dirs.codex,
    files: codexFiles,
    parse: codexParser,
    sharedIds: false,
  },
  { agent: "pi", folder: (dirs) => dirs.pi, files: piFiles, parse: piParser, sharedIds: true },
  {
    agent: "oh-my-pi",
    folder: (dirs) => dirs.omp,
    files: ompFiles,
    parse: piParser,
    sharedIds: true,
  },
  {
    agent: "cursor",
    folder: (dirs) => dirs.cursor,
    files: cursorUsageFiles,
    parse: cursorUsageParser,
    sharedIds: true,
  },
  {
    agent: "grok",
    folder: (dirs) => dirs.grok,
    files: grokUsageFiles,
    parse: grokUsageParser,
    sharedIds: true,
  },
  {
    agent: "copilot",
    folder: (dirs) => dirs.copilot,
    files: copilotFiles,
    parse: copilotParser,
    sharedIds: false,
  },
  {
    agent: "opencode",
    // Its calls are in one database, found from the environment, not in the config folder.
    folder: (dirs) => dirs.opencode,
    files: async (ctx, _base, since) => opencodeCandidates(ctx, since),
    parse: piParser,
    read: opencodeCalls,
    sharedIds: true,
  },
]
