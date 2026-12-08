import { isAbsolute, join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { homeVariable } from "../platform.ts"

export function piSessionDirectory(ctx: Ctx, cwd: string): string | null {
  const home = homeVariable(ctx.env)
  if (!home) return null
  const base = ctx.env.get("PI_CODING_AGENT_DIR") || join(home, ".pi", "agent")
  const own = `--${cwd.replace(/^[/\\]/, "").replace(/[/\\:]/g, "-")}--`
  return ctx.env.get("PI_CODING_AGENT_SESSION_DIR") || join(base, "sessions", own)
}

export function ompSessionDirectory(ctx: Ctx, cwd: string): string | null {
  const home = homeVariable(ctx.env)
  if (!home) return null
  const base = ctx.env.get("PI_CODING_AGENT_DIR") || join(home, ".omp", "agent")
  const own = `--${cwd.replace(/^[/\\]/, "").replace(/[/\\:]/g, "-")}--`
  return ctx.env.get("PI_CODING_AGENT_SESSION_DIR") || join(base, "sessions", own)
}

export function ompSessionRoots(ctx: Ctx): string[] {
  const home = homeVariable(ctx.env)
  if (!home) return []
  const base = ctx.env.get("PI_CODING_AGENT_DIR") || join(home, ".omp", "agent")
  return [...new Set([join(base, "sessions"), join(home, ".omp", "sessions")])]
}

export async function ompSessionDirs(ctx: Ctx): Promise<string[]> {
  const dirs: string[] = []
  for (const base of ompSessionRoots(ctx))
    for (const entry of await ctx.fs.entries(base).catch(() => []))
      if (entry.kind === "directory") dirs.push(join(base, entry.name))
  return dirs
}

export function opencodeDatabase(ctx: Ctx): string | null {
  const home = homeVariable(ctx.env)
  if (!home) return null
  const data = join(ctx.env.get("XDG_DATA_HOME") || join(home, ".local", "share"), "opencode")
  const name = ctx.env.get("OPENCODE_DB") || "opencode.db"
  return name === ":memory:" ? null : isAbsolute(name) ? name : join(data, name)
}

/** Cursor's folder name for a checkout: letters and digits kept, the rest dashes, none leading. */
export const cursorProjectSlug = (cwd: string) =>
  cwd.replace(/[^a-zA-Z0-9]/g, "-").replace(/^-+/, "")

/** Where Cursor keeps one transcript per chat: `projects/<project>/agent-transcripts/<id>/<id>.jsonl`. */
export function cursorProjectsDirectory(ctx: Ctx): string | null {
  const home = homeVariable(ctx.env)
  return home ? join(home, ".cursor", "projects") : null
}

/** Grok's sessions folder: `sessions/<URL-encoded cwd>/<id>/updates.jsonl`, in `GROK_HOME` when that is set. */
export function grokSessionsDirectory(ctx: Ctx): string | null {
  const home = homeVariable(ctx.env)
  if (!home) return null
  const own = ctx.env.get("GROK_HOME")
  return join(own && isAbsolute(own) ? own : join(home, ".grok"), "sessions")
}

/** Copilot's sessions folder: `session-state/<id>/events.jsonl`, in `COPILOT_HOME` when that is set. */
export function copilotSessionsDirectory(ctx: Ctx): string | null {
  const home = homeVariable(ctx.env)
  if (!home) return null
  const own = ctx.env.get("COPILOT_HOME")
  return join(own && isAbsolute(own) ? own : join(home, ".copilot"), "session-state")
}

/** Antigravity's conversations: `brain/<id>/.system_generated/logs/transcript.jsonl`. */
export function antigravityBrainDirectory(ctx: Ctx): string | null {
  const home = homeVariable(ctx.env)
  return home ? join(home, ".gemini", "antigravity-cli", "brain") : null
}

/** The readable list of Antigravity's conversations: id, workspaces, last change and idle state. */
export function antigravitySummaries(ctx: Ctx): string | null {
  const home = homeVariable(ctx.env)
  return home ? join(home, ".gemini", "antigravity-cli", "conversation_summaries.db") : null
}
