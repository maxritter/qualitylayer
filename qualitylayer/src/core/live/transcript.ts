// Transcript location and agent identification for live hooks and CLI calls.

import { realpathSync } from "node:fs"
import { isAbsolute, join, normalize, sep } from "node:path"
import type { Ctx } from "../../ctx.ts"
import {
  isCompressedRollout,
  isRollout,
  isRolloutOf,
  oncePerSession,
} from "../agents/codex-rollout.ts"
import { detectAgent, sessionIdentity } from "../agents/detect.ts"
import type { NativeAgent } from "../agents/ids.ts"
import {
  antigravityBrainDirectory,
  copilotSessionsDirectory,
  cursorProjectsDirectory,
  grokSessionsDirectory,
  ompSessionDirectory,
  piSessionDirectory,
} from "../agents/storage.ts"
import { homeVariable } from "../platform.ts"
import type { HookPayload } from "./record.ts"
import { str } from "./record-io.ts"

function canonicalTranscript(path: string, root: string): string | null {
  try {
    const candidate = realpathSync(path)
    const directory = realpathSync(root)
    return candidate.startsWith(`${directory}${sep}`) ? candidate : null
  } catch {
    return null
  }
}

/** Where each agent keeps the transcript a hook payload names. */
const TRANSCRIPT_OWNERS: readonly (readonly [NativeAgent, RegExp])[] = [
  ["codex", /[\\/]\.codex[\\/]|[\\/]rollout-/],
  ["claude-code", /[\\/]\.claude[\\/]projects[\\/]/],
  ["cursor", /[\\/]\.cursor[\\/]projects[\\/]/],
  ["grok", /[\\/]\.grok[\\/]sessions[\\/]/],
  ["copilot", /[\\/]session-state[\\/][^\\/]+[\\/]events\.jsonl$/],
  ["antigravity", /[\\/]\.gemini[\\/]antigravity-cli[\\/]/],
  ["oh-my-pi", /[\\/]\.omp[\\/]/],
]

/** What the environment names when the payload has to settle it: the two whose hooks look alike. */
const PAYLOAD_FIRST: ReadonlySet<string> = new Set(["unknown", "claude-code", "codex"])

function transcriptAgent(ctx: Ctx, transcript: string): string | null {
  const claudeRoot = ctx.env.get("CLAUDE_CONFIG_DIR")
  const inClaudeProjects =
    claudeRoot &&
    isAbsolute(transcript) &&
    transcript.endsWith(".jsonl") &&
    canonicalTranscript(transcript, join(claudeRoot, "projects"))
  if (inClaudeProjects) return "claude-code"
  return TRANSCRIPT_OWNERS.find(([, pattern]) => pattern.test(transcript))?.[0] ?? null
}

function envAgentFallback(ctx: Ctx): string | null {
  if (ctx.env.get("CODEX_THREAD_ID")?.trim()) return "codex"
  if (ctx.env.get("CLAUDE_CODE_SESSION_ID")?.trim() || ctx.env.get("CLAUDECODE")?.trim()) {
    return "claude-code"
  }
  return null
}

/**
 * Which agent a payload came from. Cursor and Grok also run Claude Code's hooks, so the payload alone
 * can look like Claude's: the variables the agent sets for its hooks and the folder of its transcript
 * name it first. Codex sends a turn id and keeps its rollouts under `sessions`; Claude Code and Codex
 * are told apart by their payload before their variables.
 */
export function agentOf(ctx: Ctx, payload: HookPayload): string | null {
  const native = detectAgent(ctx.env)
  if (!PAYLOAD_FIRST.has(native)) return native
  if (payload.turn_id !== undefined) return "codex"
  return transcriptAgent(ctx, str(payload.transcript_path)) ?? envAgentFallback(ctx)
}

/**
 * The transcript a payload names, only where the agent keeps its own: under Claude's configured `projects`
 * or Codex's `sessions`, a `.jsonl` file or Codex's compressed rollout. Anything else is not read, not even for its time.
 */
export function ownTranscript(ctx: Ctx, path: unknown): string | null {
  if (typeof path !== "string" || !isAbsolute(path)) return null
  if (!path.endsWith(".jsonl") && !isCompressedRollout(path)) return null
  const home = homeVariable(ctx.env)
  if (home === undefined) return null
  const clean = normalize(path)
  const codexHome = ctx.env.get("CODEX_HOME") || join(home, ".codex")
  if (isCompressedRollout(clean)) {
    return isRollout(clean) ? canonicalTranscript(clean, join(codexHome, "sessions")) : null
  }
  const pi = piSessionDirectory(ctx, ctx.env.cwd())
  const roots = [
    join(ctx.env.get("CLAUDE_CONFIG_DIR") || join(home, ".claude"), "projects"),
    join(codexHome, "sessions"),
    ...[
      pi,
      ompSessionDirectory(ctx, ctx.env.cwd()),
      cursorProjectsDirectory(ctx),
      grokSessionsDirectory(ctx),
      copilotSessionsDirectory(ctx),
      antigravityBrainDirectory(ctx),
    ].filter((dir): dir is string => dir !== null),
  ]
  return roots.map((root) => canonicalTranscript(clean, root)).find((p) => p !== null) ?? null
}

async function names(ctx: Ctx, dir: string): Promise<string[]> {
  try {
    return (await ctx.fs.readdir(dir)).sort((a, b) => a.localeCompare(b)).reverse()
  } catch {
    return []
  }
}

async function piTranscript(ctx: Ctx, id: string): Promise<string | null> {
  const root = piSessionDirectory(ctx, ctx.env.cwd())
  if (!root || !/^[A-Za-z0-9_-]{1,128}$/.test(id)) return null
  const file = (await names(ctx, root)).find((name) => name.endsWith(`_${id}.jsonl`))
  return file ? join(root, file) : null
}

async function claudeTranscript(
  ctx: Ctx,
  home: string | undefined,
  id: string,
): Promise<string | null> {
  if (home === undefined || !/^[A-Za-z0-9_-]+$/.test(id)) return null
  const projects = join(ctx.env.get("CLAUDE_CONFIG_DIR") || join(home, ".claude"), "projects")
  const own = join(projects, ctx.env.cwd().replace(/[^a-zA-Z0-9]/g, "-"), `${id}.jsonl`)
  if (await ctx.fs.exists(own)) return own
  for (const dir of await names(ctx, projects)) {
    const file = join(projects, dir, `${id}.jsonl`)
    if (await ctx.fs.exists(file)) return file
  }
  return null
}

async function codexDayDirs(ctx: Ctx, sessions: string, maxDays: number): Promise<string[]> {
  const dirs: string[] = []
  for (const year of await names(ctx, sessions)) {
    for (const month of await names(ctx, join(sessions, year))) {
      for (const day of await names(ctx, join(sessions, year, month))) {
        dirs.push(join(sessions, year, month, day))
        if (dirs.length >= maxDays) return dirs
      }
    }
  }
  return dirs
}

async function codexTranscript(
  ctx: Ctx,
  home: string | undefined,
  id: string,
): Promise<string | null> {
  if (home === undefined || !/^[A-Za-z0-9_-]+$/.test(id)) return null
  const sessions = join(ctx.env.get("CODEX_HOME") || join(home, ".codex"), "sessions")
  for (const dir of await codexDayDirs(ctx, sessions, 7)) {
    const found = oncePerSession(await names(ctx, dir), (name) => name).find((name) =>
      isRolloutOf(name, id),
    )
    if (found !== undefined) return join(dir, found)
  }
  return null
}

async function ownAgentRecord(
  ctx: Ctx,
  agent: "cursor" | "grok" | "antigravity" | "copilot",
  id: string,
): Promise<string | null> {
  const { ownRecordPath } = await import("../conversation/locate.ts")
  return ownRecordPath(ctx, agent, ctx.env.cwd(), id)
}

/**
 * The transcript of the session running this command, found once: Claude Code keeps it under
 * `projects/<the directory, every other character a dash>/<id>.jsonl`, Codex under
 * `sessions/YYYY/MM/DD/rollout-<time>-<id>.jsonl[.zst]` (newest days first, a week back at most).
 */
export async function transcriptOf(
  ctx: Ctx,
): Promise<{ agent: string; path: string | null } | null> {
  const ownSession = sessionIdentity(ctx.env)
  if (!ownSession) return null
  const home = homeVariable(ctx.env)
  const { agent, id } = ownSession
  let path: string | null | undefined
  if (agent === "opencode") path = null
  else if (agent === "pi") path = await piTranscript(ctx, id)
  else if (agent === "claude-code") path = await claudeTranscript(ctx, home, id)
  else if (agent === "codex") path = await codexTranscript(ctx, home, id)
  else if (
    agent === "cursor" ||
    agent === "grok" ||
    agent === "antigravity" ||
    agent === "copilot"
  ) {
    path = await ownAgentRecord(ctx, agent, id)
  }
  return path === undefined ? null : { agent, path }
}
