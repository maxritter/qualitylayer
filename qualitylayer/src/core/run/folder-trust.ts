// The folder trust a managed start brings along, so that a session without permission prompts does not
// stall on its agent's first question. Antigravity and Codex take it for one session. Claude Code has no
// such argument; its documentation names the entry to set instead: `projects["<folder>"].hasTrustDialogAccepted`
// in `.claude.json` (code.claude.com/docs/en/permissions, "Project allow rules and workspace trust").

import { basename, dirname, join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { isRecord } from "../config-rules.ts"
import { readText } from "../install/agent-settings-core.ts"
import { grantedFolders } from "./launch-args.ts"
import { type LaunchSpecInput, resolvePermission } from "./launch-spec.ts"

type Env = Readonly<Record<string, string | undefined>>
/** Where the session runs, and the checkout the person chose as the project when it runs in a worktree of it. */
type Place = { cwd: string; sourceCheckout?: string | undefined }

const TRUST = "hasTrustDialogAccepted"

/** The folder Claude Code keys the trust on: the main checkout's root, or the folder itself outside Git. */
async function trustKey(ctx: Ctx, cwd: string): Promise<string> {
  const common = await ctx.git.commonDir(cwd)
  if (common !== null && basename(common) === ".git") return dirname(common)
  return (await ctx.git.topLevel(cwd)) ?? cwd
}

/** `text` with the one entry added, everything else byte for byte; null when it answers already or cannot be kept so. */
function withTrust(text: string, key: string): string | null {
  const saved: unknown = JSON.parse(text)
  if (!isRecord(saved) || (saved.projects !== undefined && !isRecord(saved.projects))) return null
  const entry = saved.projects?.[key]
  // An answer that is there stays, a "no" too.
  if (entry !== undefined && (!isRecord(entry) || TRUST in entry)) return null
  const end = text.slice(text.trimEnd().length)
  const indent = [2, 0].find((spaces) => JSON.stringify(saved, null, spaces) + end === text)
  if (indent === undefined) return null
  const projects = { ...saved.projects, [key]: { ...entry, [TRUST]: true } }
  return JSON.stringify({ ...saved, projects }, null, indent) + end
}

/**
 * Trust the person's project for Claude Code: that folder only, never a parent of it or the home
 * folder. Whatever stands in the way leaves the file alone: Claude Code asks, and the App names it.
 */
async function trustClaudeFolder(ctx: Ctx, env: Env, place: Place): Promise<void> {
  const folder = env.CLAUDE_CONFIG_DIR || env.HOME
  if (!folder) return
  const file = join(folder, ".claude.json")
  try {
    const key = await trustKey(ctx, place.cwd)
    if ((key !== place.cwd && key !== place.sourceCheckout) || key === env.HOME) return
    // Read right before the write: a running Claude Code saves this file too.
    const next = withTrust(await ctx.fs.readFile(file), key)
    if (next !== null) await ctx.fs.atomicWrite(file, next, { mode: 0o600, followSymlink: true })
  } catch {
    /* No file yet, or one that does not parse. */
  }
}

/** Whether the person's Codex settings hold an answer for this folder, "untrusted" included, or cannot be read. */
async function codexAnswered(ctx: Ctx, env: Env, cwd: string): Promise<boolean> {
  const folder = env.CODEX_HOME || (env.HOME ? join(env.HOME, ".codex") : "")
  try {
    const text = await readText(ctx, join(folder, "config.toml"))
    const saved: unknown = text === null ? {} : Bun.TOML.parse(text)
    if (!isRecord(saved)) return true
    const entry = isRecord(saved.projects) ? saved.projects[cwd] : undefined
    return isRecord(entry) && entry.trust_level !== undefined
  } catch {
    return true
  }
}

/**
 * The folders `launchSpec` tells the agent to trust for this session: the project the person chose, and
 * for Antigravity what QualityLayer grants it. Codex and Claude Code only for a task or a factory without permission prompts.
 */
export async function trustedFolders(
  ctx: Ctx,
  input: LaunchSpecInput,
  place: Place,
  env: Env,
): Promise<string[] | undefined> {
  if (input.agent === "antigravity") return [place.cwd, ...grantedFolders(input)]
  const works = ["task", "new-task", "factory"].includes(input.purpose.kind)
  if (!works || resolvePermission(input.agent, input.perm, input.permMode).level !== "bypass")
    return undefined
  if (input.agent === "claude-code") await trustClaudeFolder(ctx, env, place)
  if (input.agent !== "codex" || place.cwd === env.HOME) return undefined
  // The session argument would win over the person's own answer, so it is left out where there is one.
  return (await codexAnswered(ctx, env, place.cwd)) ? undefined : [place.cwd]
}
