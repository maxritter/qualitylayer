// What becomes of a permission request nobody answers in the App. A hook that ends without an answer leaves
// the request to the agent, and that is not always its dialog:
//
// - Claude Code runs the hook only when it is about to show its dialog (or would refuse a call that cannot
//   prompt); its auto mode has decided before. OpenCode's own prompt already stands beside the hook.
// - Codex runs the hook before it picks a reviewer, and takes no "ask" from it. Without
//   `approvals_reviewer = "user"` its automatic reviewer may allow the call; that is its default for an
//   OpenAI session that may write to its workspace. The session record says who reviews each turn.

import type { Ctx } from "../../ctx.ts"
import type { NativeAgent } from "../agents/ids.ts"
import { resolvePermission } from "../run/launch-permissions.ts"
import { readRun } from "../run/registry.ts"
import { isApprovalObject } from "./approvals-viewing.ts"
import type { PendingApproval } from "./types.ts"

export type Unanswered = NonNullable<PendingApproval["unanswered"]>

/** The end of a session record that holds the turn's own settings: one turn can be long. */
const TAIL_BYTES = 8 * 1024 * 1024

async function tailOf(ctx: Ctx, path: string): Promise<string> {
  const size = (await ctx.fs.stat?.(path))?.size
  if (size === undefined || ctx.fs.readRange === undefined) return ctx.fs.readFile(path)
  return ctx.fs.readRange(path, Math.max(0, size - TAIL_BYTES))
}

function turnSettings(line: string): Record<string, unknown> | null {
  if (!line.includes('"turn_context"')) return null
  try {
    const row: unknown = JSON.parse(line)
    return isApprovalObject(row) && row.type === "turn_context" && isApprovalObject(row.payload)
      ? row.payload
      : null
  } catch {
    return null
  }
}

/** Who reviews this turn of a Codex session, as its record says; undefined when it does not. */
async function codexReviewer(ctx: Ctx, payload: Record<string, unknown>): Promise<unknown> {
  const { transcript_path: path, turn_id: turn } = payload
  if (typeof path !== "string" || path === "") return undefined
  try {
    const lines = (await tailOf(ctx, path)).split("\n")
    for (let at = lines.length - 1; at >= 0; at--) {
      const settings = turnSettings(lines[at] ?? "")
      if (settings !== null)
        return settings.turn_id === turn ? settings.approvals_reviewer : undefined
    }
  } catch {
    // Unreadable is unknown.
  }
  return undefined
}

/** Whether the person started this session in a mode that lets calls through without them. */
function choseReviewer(ctx: Ctx, session: string): boolean {
  const id = ctx.env.get("QUALITYLAYER_RUN")
  const run = id ? readRun(ctx.home, id) : null
  if (run?.agent !== "codex" || run.nativeSession !== session) return false
  try {
    return resolvePermission("codex", run.settings?.perm, run.settings?.permMode).level !== "own"
  } catch {
    return false
  }
}

export async function unansweredOf(
  ctx: Ctx,
  agent: NativeAgent,
  payload: Record<string, unknown>,
): Promise<Unanswered> {
  if (agent === "claude-code" || agent === "opencode") return "asks"
  if (agent !== "codex") return "denied"
  if ((await codexReviewer(ctx, payload)) === "user") return "asks"
  return choseReviewer(ctx, String(payload.session_id)) ? "reviewer" : "denied"
}
