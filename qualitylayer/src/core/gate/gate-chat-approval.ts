import type { Ctx } from "../../ctx.ts"
import { STANDARD_FACTORY_ID } from "../../factory-contracts.ts"
import { readTaskFactoryRun } from "../factory-runtime/pin-store.ts"
import { resolveRepo } from "../paths.ts"
import { isArchived } from "../task/archive.ts"
import { terminalTaskFor } from "../task/chat-questions.ts"
import { approvalAsked } from "../task/prompts.ts"
import { approvesInAgent } from "../task/sides.ts"
import { isTerminal, listTasks, type Task } from "../task/store.ts"
import { approvalFloor, recheckedReview } from "./gate-phase.ts"
import { record } from "./gate-record.ts"
import { CHAT_APPROVAL, FINAL, type GateFile, isApproval, openGate } from "./gate-types.ts"

export async function isTerminalOwnerMismatch(
  ctx: Ctx,
  task: Task,
  session: string,
): Promise<boolean> {
  if (!approvesInAgent(task)) return false
  return (await terminalTaskFor(ctx, session))?.runtimeDir !== task.runtimeDir
}

// Standard still uses document approvals. A custom factory gate needs its own explicit key.
async function acceptsDocumentApproval(ctx: Ctx, task: Task): Promise<boolean> {
  if (task.layout !== "factory-v1") return true
  if (task.factory?.id !== STANDARD_FACTORY_ID) return false
  const run = await readTaskFactoryRun(ctx, task.runtimeDir)
  return (
    run?.factoryId === STANDARD_FACTORY_ID &&
    run.runId === task.factory.runId &&
    run.executingStageId === task.stage &&
    (task.stage === "plan" || task.stage === "verify")
  )
}

async function findSingleSessionGate(
  ctx: Ctx,
  session: string,
): Promise<{ task: Task; gate: GateFile } | null> {
  const repo = await resolveRepo(ctx)
  if (!repo.ok) return null
  const mine: { task: Task; gate: GateFile }[] = []
  for (const task of await listTasks(ctx, repo.data)) {
    if (isTerminal(task.stage) || (await isArchived(ctx, task))) continue
    const gate = (await openGate(ctx, task)) ?? (await recheckedReview(ctx, task))
    if (gate?.session === session && (await acceptsDocumentApproval(ctx, task)))
      mine.push({ task, gate })
  }
  return mine.length === 1 ? (mine[0] ?? null) : null
}

/**
 * A person typed an approval in an agent's chat (the agent's prompt hook passes it on): it counts
 * for the one open gate of the repository at the hook's directory that this very session opened,
 * and for nothing else. Returns what the person is told, or null when nothing was recorded.
 */
export async function recordChatApproval(
  ctx: Ctx,
  input: { session: string; prompt: string },
): Promise<string | null> {
  if (input.session === "" || !isApproval(input.prompt)) return null
  const only = await findSingleSessionGate(ctx, input.session)
  if (only === null || (await isTerminalOwnerMismatch(ctx, only.task, input.session))) return null
  const floor = await approvalFloor(ctx, only.task, only.gate)
  if (!(await approvalAsked(ctx, only.task, input.session, input.prompt, { after: floor })))
    return null
  const recorded = await record(ctx, only.task, "approved", { by: "chat", asked: input.prompt })
  if (!recorded.ok) return null
  return `${CHAT_APPROVAL} ${only.gate.target === FINAL ? "the final review" : only.gate.target}.`
}
