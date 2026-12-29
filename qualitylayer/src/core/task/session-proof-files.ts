import { dirname, join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { isRolloutOf, oncePerSession } from "../agents/codex-rollout.ts"
import { ompSessionDirs, piSessionDirectory } from "../agents/storage.ts"
import { homeVariable } from "../platform.ts"
import { ownRecordPath, sortedNames } from "./session-proof-own-files.ts"
import { readSessionRecord } from "./session-proof-record.ts"
import { type SessionRequest, safeSessionId } from "./session-proof-types.ts"

async function claudeTranscriptPath(
  ctx: Ctx,
  home: string,
  cwd: string,
  session: string,
): Promise<string | undefined> {
  const projects = join(ctx.env.get("CLAUDE_CONFIG_DIR") || join(home, ".claude"), "projects")
  const own = join(projects, cwd.replace(/[^a-zA-Z0-9]/g, "-"), `${session}.jsonl`)
  if (await ctx.fs.exists(own)) return own
  for (const dir of await sortedNames(ctx, projects)) {
    const candidate = join(projects, dir, `${session}.jsonl`)
    if (await ctx.fs.exists(candidate)) return candidate
  }
  return undefined
}

async function piSiblingTranscript(ctx: Ctx, dir: string, session: string): Promise<string | null> {
  let file: string | null = null
  for (const name of await sortedNames(ctx, dirname(dir))) {
    const candidate = join(dirname(dir), name)
    if (candidate === dir) continue
    const found = (await sortedNames(ctx, candidate)).filter((entry) =>
      entry.endsWith(`_${session}.jsonl`),
    )
    if (found.length > 1 || (found.length === 1 && file !== null)) return null
    if (found.length === 1) file = join(candidate, found[0] as string)
  }
  return file
}

async function piTranscriptPath(ctx: Ctx, cwd: string, session: string): Promise<string | null> {
  const dir = piSessionDirectory(ctx, cwd)
  if (!dir) return null
  const own = (await sortedNames(ctx, dir)).filter((name) => name.endsWith(`_${session}.jsonl`))
  if (own.length > 1) return null
  if (own.length === 1) return join(dir, own[0] as string)
  return ctx.env.get("PI_CODING_AGENT_SESSION_DIR") ? null : piSiblingTranscript(ctx, dir, session)
}

/** Oh My Pi writes Pi's format under folders of its own; an id in two of them names no session. */
async function ompTranscriptPath(ctx: Ctx, session: string): Promise<string | null> {
  const own = ctx.env.get("PI_CODING_AGENT_SESSION_DIR")
  const found: string[] = []
  for (const dir of own ? [own] : await ompSessionDirs(ctx))
    for (const name of await sortedNames(ctx, dir))
      if (name.endsWith(`_${session}.jsonl`)) found.push(join(dir, name))
  return found.length === 1 ? (found[0] as string) : null
}

async function codexTranscriptPath(
  ctx: Ctx,
  home: string,
  session: string,
): Promise<string | null> {
  const sessions = join(ctx.env.get("CODEX_HOME") || join(home, ".codex"), "sessions")
  for (const year of await sortedNames(ctx, sessions)) {
    for (const month of await sortedNames(ctx, join(sessions, year))) {
      for (const day of await sortedNames(ctx, join(sessions, year, month))) {
        const dir = join(sessions, year, month, day)
        const found = oncePerSession(
          (await sortedNames(ctx, dir)).filter((name) => isRolloutOf(name, session)),
          (name) => name,
        )
        if (found.length > 1) return null
        if (found.length === 1) return join(dir, found[0] as string)
      }
    }
  }
  return null
}

export async function readTranscriptText(
  ctx: Ctx,
  request: SessionRequest,
  since?: number,
): Promise<string | null> {
  const home = homeVariable(ctx.env)
  if (!home || !safeSessionId(request.session)) return null
  const { agent, session } = request
  const cwd = request.cwd ?? ctx.env.cwd()
  let file: string | null | undefined = await ownRecordPath(ctx, request)
  if (agent === "claude-code") file = (await claudeTranscriptPath(ctx, home, cwd, session)) ?? file
  else if (agent === "pi") file = await piTranscriptPath(ctx, cwd, session)
  else if (agent === "oh-my-pi") file = await ompTranscriptPath(ctx, session)
  else if (agent === "codex") file = await codexTranscriptPath(ctx, home, session)
  return file ? readSessionRecord(ctx, agent, file, since) : null
}
