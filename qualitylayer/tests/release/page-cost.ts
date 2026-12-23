import { readdirSync, readFileSync, statSync } from "node:fs"
import { join } from "node:path"
import {
  gateCodexProfiles,
  gateNativeRecords,
  walkOwned,
} from "../../scripts/transcript-cost-gate.ts"
import { priceOf } from "../../src/core/cost/prices.ts"
import { recordCalls } from "../../src/core/cost/session-calls.ts"
import { type Call, claudeCalls, codexCalls } from "../../src/core/cost/transcripts.ts"
import type { Ctx } from "../../src/ctx.ts"
import type { PageReport } from "./page-evidence.ts"

// Only the lead's own calls. Concurrent reviews and helpers belong to the run total.
async function leadCalls(ctx: Ctx, root: string, agent: string) {
  const logs = join(root, "logs")
  if (agent === "codex")
    return gateCodexProfiles(root, logs).files.flatMap((path) => {
      const session = codexCalls(readFileSync(path, "utf8"))
      return session.parent ? [] : session.calls
    })
  if (agent === "claude-code") {
    const seen = new Set<string>()
    return walkOwned(root, join(root, "home/.claude/projects"), (n) => n.endsWith(".jsonl"))
      .filter((path) => !path.includes("/subagents/"))
      .flatMap((path) => claudeCalls(readFileSync(path, "utf8"), seen).calls)
  }
  const calls: Call[] = []
  for (const record of gateNativeRecords(root, logs))
    if (record.path) calls.push(...(await recordCalls(ctx, record.agent, record.path)))
  return calls
}

export function usageBetween(calls: Call[], start: number, end: number) {
  const inside = calls.filter((c) => c.at !== null && c.at >= start && c.at <= end)
  const prices = inside.map((c) => (c.missingTokens ? null : priceOf(c.model, c.tokens, c.pricing)))
  return {
    minutes: Math.round((end - start) / 600) / 100,
    calls: inside.length || null,
    usd:
      !prices.length || prices.includes(null)
        ? null
        : prices.reduce<number>((sum, n) => sum + (n ?? 0), 0),
  }
}

/** Elapsed intervals, never a claim about time spent thinking exclusively about a page. */
export async function pageCosts(ctx: Ctx, root: string, agent: string, pages: PageReport[]) {
  if (!pages.length) return []
  const calls = await leadCalls(ctx, root, agent)
  const dir = join(root, "observed")
  const marks = readdirSync(dir)
    .filter((name) => name.startsWith("page-"))
    .map((name) => ({ name, at: statSync(join(dir, name)).mtimeMs }))
  return pages.map((page) => {
    const { name, drawnAt, stageStartedAt, observedAt } = page
    const times = (action: string) =>
      marks
        .filter(
          (m) =>
            m.name.startsWith(`${name}.${action}.`) && m.at >= stageStartedAt && m.at <= observedAt,
        )
        .map((m) => m.at)
        .sort((a, b) => a - b)
    const start = times("new")[0]
    const end = times("check").at(-1)
    return {
      folder: page.folder,
      start,
      end,
      returnToFile:
        drawnAt && page.returnStartedAt && drawnAt >= page.returnStartedAt
          ? usageBetween(calls, page.returnStartedAt, drawnAt)
          : null,
      stageToFile:
        drawnAt && drawnAt >= stageStartedAt ? usageBetween(calls, stageStartedAt, drawnAt) : null,
      newToCheck: start && end && end >= start ? usageBetween(calls, start, end) : null,
    }
  })
}
