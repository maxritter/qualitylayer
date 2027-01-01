// What is open for a round's stages: each stage's `work` command, run in the main checkout with the
// person's sign-ins. No model is asked, so a quiet hour costs one short command per stage.

import type { Ctx } from "../../ctx.ts"
import type { FactoryRef, FactorySpec, FactoryStageDef } from "../../factory-contracts.ts"
import { windows } from "../platform.ts"
import { type Ran, runBounded } from "./bounded-process.ts"
import { buildScrubbedCheckEnv, DEFAULT_CHECK_TIMEOUT_SECONDS } from "./component-commands.ts"
import { sha256Text } from "./pin-record.ts"
import { changeSchedulerEntry, readSchedulerEntry, type StageMemory } from "./scheduler-state.ts"
import { collectStages } from "./stage-map.ts"

export type StageWork = {
  stage: string
  /** `same`: what an earlier round already took up. `failed`: the command could not say. */
  state: "new" | "nothing" | "same" | "failed"
  /** What the command printed; for `failed`, why in one line. */
  text: string
  digest: string
}

/** What an agent reads of a command's output; the digest covers all of it. */
const TEXT_MAX = 20_000
const LINE_MAX = 300
const WORK_MINUTES = DEFAULT_CHECK_TIMEOUT_SECONDS / 60

/**
 * The command in the platform's shell. In a pipe every part counts: `gh … | jq …` without a sign-in
 * would otherwise print nothing and pass for a quiet hour.
 */
function argvOf(ctx: Ctx, command: string): string[] {
  if (windows) return ["cmd", "/d", "/s", "/c", `"${command}"`]
  const bash = Bun.which("bash", { PATH: ctx.env.get("PATH") ?? "" })
  return bash ? [bash, "-o", "pipefail", "-c", command] : ["/bin/sh", "-c", command]
}

const lastLine = (text: string): string =>
  Bun.stripANSI(text).trimEnd().split("\n").at(-1)?.trim().slice(0, LINE_MAX) ?? ""

/** Why the command's output does not count, or null when it does. */
function failureOf(ran: Ran, timeoutMs: number): string | null {
  if (ran.timedOut) return `It gave no answer within ${Math.round(timeoutMs / 60_000)} minutes.`
  if (ran.outputExceeded) return "It printed more than 4 MB."
  if (ran.exitCode === 0) return null
  return lastLine(ran.stderr) || lastLine(ran.stdout) || `It ended with code ${ran.exitCode}.`
}

const shortened = (text: string): string =>
  text.length <= TEXT_MAX
    ? text
    : `${text.slice(0, TEXT_MAX)}\n(${text.length - TEXT_MAX} more characters are left out here)`

async function openIn(
  ctx: Ctx,
  cwd: string,
  { id, work = "", guardrails }: FactoryStageDef,
  seen: string | undefined,
): Promise<StageWork> {
  // The scheduler waits for the answer: one that hangs may not hold every other schedule for long.
  const minutes = Math.min(guardrails?.maxMinutes ?? Number.POSITIVE_INFINITY, WORK_MINUTES)
  const timeoutMs = minutes * 60_000
  const failed = (text: string): StageWork => ({ stage: id, state: "failed", text, digest: "" })
  try {
    const ran = await runBounded(ctx, argvOf(ctx, work), {
      cwd,
      env: buildScrubbedCheckEnv(ctx.env),
      timeoutMs,
    })
    const why = failureOf(ran, timeoutMs)
    if (why !== null) return failed(why)
    const text = ran.stdout.trim()
    if (text === "") return { stage: id, state: "nothing", text, digest: "" }
    const digest = sha256Text(text)
    return { stage: id, state: digest === seen ? "same" : "new", text: shortened(text), digest }
  } catch (error) {
    return failed(error instanceof Error ? error.message : String(error))
  }
}

/** Every stage that names a `work` command, with what it has open now. */
function findWork(
  ctx: Ctx,
  {
    checkoutRoot,
    spec,
    before,
  }: { checkoutRoot: string; spec: FactorySpec; before: Readonly<Record<string, StageMemory>> },
): Promise<StageWork[]> {
  const stages = [...collectStages(spec).values()].filter(({ stage }) => stage.work)
  return Promise.all(
    stages.map(({ stage }) => openIn(ctx, checkoutRoot, stage, before[stage.id]?.seen)),
  )
}

/** What came and went is new when it comes again. */
const withoutClosed = (
  stages: Readonly<Record<string, StageMemory>>,
  work: readonly StageWork[],
): Record<string, StageMemory> => {
  const closed = new Set(work.filter(({ state }) => state === "nothing").map(({ stage }) => stage))
  return Object.fromEntries(
    Object.entries(stages).map(([id, memory]) => [
      id,
      closed.has(id) ? { ...memory, seen: "" } : memory,
    ]),
  )
}

/**
 * What is open for a due trigger, whether a round is due for it, and in words what could not be read: a
 * command that fails never passes for a quiet hour. `again`: there is a new reason to look, so what an
 * earlier round took up counts once more.
 */
export async function openWork(
  ctx: Ctx,
  ref: FactoryRef,
  automationId: string,
  { checkoutRoot, spec, again }: { checkoutRoot: string; spec: FactorySpec; again: boolean },
): Promise<{ work: StageWork[]; due: boolean; lastError?: string }> {
  const before = (await readSchedulerEntry(ctx, ref, automationId))?.stages ?? {}
  const work = await findWork(ctx, { checkoutRoot, spec, before: again ? {} : before })
  if (work.some(({ stage, state }) => state === "nothing" && before[stage]?.seen))
    await changeSchedulerEntry(ctx, ref, automationId, (kept) => ({
      ...kept,
      stages: withoutClosed(kept.stages ?? {}, work),
    }))
  const failed = work
    .filter(({ state }) => state === "failed")
    .map(({ stage, text }) => `${spec.blueprint.stages[stage]?.displayName ?? stage}: ${text}`)
  return {
    work,
    // A factory without any `work` command has its schedule alone to say when it is time.
    due: work.length === 0 || work.some(({ state }) => state === "new"),
    ...(failed.length > 0 ? { lastError: failed.join("\n") } : {}),
  }
}
