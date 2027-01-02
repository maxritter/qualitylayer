// `qualitylayer factory triggers run <ref> <id>`: one round now. A trigger that is on needs no further yes;
// for one that is off the person's words allow this one round and switch nothing on.

import { notAllowed } from "../../core/factory-runtime/automation-allowed.ts"
import { NOT_RUNNABLE, runAutomationNow } from "../../core/factory-runtime/automation-now.ts"
import { currentDefinition } from "../../core/factory-runtime/enabled-automations.ts"
import { listAutomationRuntimeStates } from "../../core/factory-runtime/inbound-scheduler.ts"
import { readLocalAutomationRecord } from "../../core/factory-runtime/local-state.ts"
import { waitWords } from "../../core/factory-runtime/trigger-rows.ts"
import { resolveRepo } from "../../core/paths.ts"
import { registerProject } from "../../core/task/store.ts"
import { type Ctx, err, type Result } from "../../ctx.ts"
import type { RunNowResult } from "../../factory-contracts.ts"
import { liveLock } from "../../server/lock.ts"
import { askPerson, type ShownTrigger } from "./factory-trigger-round.ts"

const iso = (time: number | null) => (time === null ? null : new Date(time).toISOString())

async function nextWords(ctx: Ctx, { started, why }: RunNowResult, factoryId: string) {
  if (!started) return why
  const see = `See it: qualitylayer factory runs ${factoryId}`
  return (await liveLock(ctx)) === null
    ? `${see}. QualityLayer is not running: qualitylayer app ensure`
    : see
}

export async function runNow(
  ctx: Ctx,
  trigger: ShownTrigger,
  asked: string | undefined,
): Promise<Result<unknown>> {
  const { ref, checkoutRoot, spec, treeDigest, automation } = trigger
  const local = await readLocalAutomationRecord(ctx, ref, ref.factoryId, automation.id)
  if (!(await currentDefinition(ctx, { ref, automationId: automation.id })))
    return err({ code: "bad_args", message: NOT_RUNNABLE })
  const now = { ref, checkoutRoot, spec, automation, definitionDigest: treeDigest }
  const barred = await notAllowed(ctx, now)
  // One that is on and cannot be checked now says why; new words would not help.
  const isOn = barred === null || barred.outcome === "failed"
  const reply = isOn ? null : await askPerson(ctx, trigger, asked, "once")
  if (reply) return reply
  const repo = await resolveRepo(ctx)
  if (repo.ok) await registerProject(ctx, repo.data)
  const yes = isOn ? null : { digest: treeDigest, since: local?.askedAt ?? null }
  const result = await runAutomationNow(
    ctx,
    { ref, checkoutRoot, automationId: automation.id },
    yes,
  )
  const states = await listAutomationRuntimeStates(ctx, now)
  const state = states.find(({ automationId }) => automationId === automation.id)
  const waits = state ? waitWords(state) : null
  const data = {
    trigger: `${ref.factoryId} ${automation.id}`,
    run: result.run,
    started: result.started,
    state: result.state,
    next_at: iso(state?.nextRunAt ?? null),
    last: iso(state?.lastTickAt ?? null),
    timezone: state?.timezone ?? "UTC",
    next: [await nextWords(ctx, result, ref.factoryId), waits].filter(Boolean).join(". "),
  }
  // An agent reads this answer, so it is JSON in every terminal.
  return { ok: true, data, terminalText: JSON.stringify(data, null, 2) }
}
