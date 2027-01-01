// What QualityLayer runs itself on the finished code, side by side: the project's checks, the scans and
// code health, then the points whose command is older than the code. Nothing runs again on code it ran on.

import { createHash } from "node:crypto"
import { join } from "node:path"
import { type Ctx, ok, type Result } from "../../ctx.ts"
import { type CheckReply, commandsFor, runCheck, shellRunner } from "../checks.ts"
import { securityScansModeOf } from "../config.ts"
import { taskConfig, taskParameters } from "../factory/task-settings.ts"
import { runVerifySuite } from "../factory-runtime/verify-stage.ts"
import { besideChange } from "../git/task-change.ts"
import type { Task } from "../task/store.ts"
import { type DeterministicVerifyReport, runDeterministicVerify } from "../verify-deterministic.ts"
import { pointStates } from "./points.ts"
import { recordPoint } from "./prove-points.ts"
import { attempt, codeNow, readPointRuns, savePointRun } from "./runs.ts"

export type Proven = {
  checks: CheckReply["results"]
  report: DeterministicVerifyReport
}

type Scanned = Pick<DeterministicVerifyReport, "security" | "qlty" | "formal">

const scannedPath = (task: Task) => join(task.runtimeDir, "scanned.json")

/** Whether every lane came to a result: one that could not run is tried again. */
export const conclusive = ({ security, qlty }: Scanned): boolean =>
  qlty.state !== "not_checked" && !security.some(({ state }) => state === "not_checked")

/** What the scans depend on: the code, and which of them the person switched on. */
async function scanKey(ctx: Ctx, task: Task): Promise<string | null> {
  const [{ code }, config, params] = await Promise.all([
    codeNow(ctx, task),
    taskConfig(ctx, task),
    taskParameters(ctx, task).catch(() => ({})),
  ])
  if (code === null) return null
  const settings = [securityScansModeOf(config), config.securityScans, params]
  return createHash("sha256")
    .update(JSON.stringify([code, settings]))
    .digest("hex")
}

async function scan(ctx: Ctx, task: Task): Promise<DeterministicVerifyReport> {
  const key = await scanKey(ctx, task)
  const kept = await ctx.fs
    .readFile(scannedPath(task))
    .then((text) => JSON.parse(text) as Scanned & { key: string })
    .catch(() => null)
  if (key !== null && kept?.key === key) {
    const { security, qlty, formal } = kept
    const off = { includeSecurity: false, includeQlty: false, includeFormal: false }
    const report = await runDeterministicVerify(ctx, { ...off, includeChecks: false })
    return { ...report, security, qlty, formal }
  }
  const report = await runDeterministicVerify(ctx, { includeChecks: false })
  if (key !== null && conclusive(report) && (await scanKey(ctx, task)) === key) {
    const { security, qlty, formal } = report
    await ctx.fs.atomicWrite(
      scannedPath(task),
      `${JSON.stringify({ key, security, qlty, formal })}\n`,
    )
  }
  return report
}

async function check(ctx: Ctx, task: Task): Promise<Result<CheckReply["results"]>> {
  const named = await commandsFor(ctx, task)
  if (!named.ok) return named
  if (named.data.now.length === 0) return ok([])
  const ran = await runCheck(ctx, task)
  return ran.ok ? ok(ran.data.results) : ran
}

/** Whether a run counts beside what lies there now; one on the same whole checkout is noted with it. */
async function besideStands(ctx: Ctx, task: Task, asked: string, now: string[]): Promise<boolean> {
  const run = (await readPointRuns(ctx, task)).findLast((each) => each.asked === asked)
  if (run === undefined || (run.beside ?? []).join("\n") === now.join("\n")) return true
  if (run.content === null || run.content !== (await codeNow(ctx, task)).content) return false
  await savePointRun(ctx, task, { ...run, beside: now })
  return true
}

/** Run what proves a point by a command and did not run yet, is older than the code or ran beside other files. */
async function runPoints(ctx: Ctx, task: Task, checks: CheckReply["results"]): Promise<void> {
  const beside = await besideChange(ctx, task)
  // One command that proves several points runs once.
  const ran = new Map<string, Awaited<ReturnType<typeof attempt>>>()
  for (const { point, proof } of await pointStates(ctx, task)) {
    const last = proof.find((each) => each.by === "command")
    if (last === undefined) continue
    if (last.current && (await besideStands(ctx, task, point.outcome, beside))) continue
    // The project's checks just ran it: that run is the point's too.
    const same = checks.find(({ command, exit }) => command === last.command && exit === 0)
    const done =
      same?.log == null
        ? (ran.get(last.command) ?? (await attempt(ctx, task, last.command, shellRunner)))
        : {
            ran: { exit: 0, ms: 0, output: await ctx.fs.readFile(same.log).catch(() => "") },
            on: await codeNow(ctx, task),
            moved: false,
          }
    ran.set(last.command, done)
    await recordPoint(ctx, task, point, last, done)
  }
}

export async function prove(ctx: Ctx, task: Task): Promise<Result<Proven>> {
  const [checked, scanned] = await Promise.all([check(ctx, task), scan(ctx, task)])
  if (!checked.ok) return checked
  const checks = checked.data
  const report: DeterministicVerifyReport = {
    ...scanned,
    checks: checks.map((each) => ({
      command: each.command,
      passed: each.passed,
      exitCode: each.exit,
      elapsedMs: Math.round(each.secs * 1000),
      output: each.notRun ?? "",
    })),
  }
  const suite = await runVerifySuite(ctx, task, {
    ...report,
    ok: scanned.ok && checks.every(({ passed }) => passed),
  })
  if (!suite.ok) return suite
  await runPoints(ctx, task, checks)
  return ok({ checks, report })
}
