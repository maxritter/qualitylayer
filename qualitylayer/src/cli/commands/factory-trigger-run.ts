// `qualitylayer factory triggers run <ref> <id>`: one round now. A trigger that is on needs no further yes;
// for one that is off the person's words allow this one round and switch nothing on.

import {
  isOnFor,
  NOT_RUNNABLE,
  runAutomationNow,
} from "../../core/factory-runtime/automation-now.ts"
import { currentDefinition } from "../../core/factory-runtime/enabled-automations.ts"
import { listAutomationRuntimeStates } from "../../core/factory-runtime/inbound-scheduler.ts"
import { readLocalAutomationRecord } from "../../core/factory-runtime/local-state.ts"
import { waitWords } from "../../core/factory-runtime/trigger-rows.ts"
import { resolveRepo } from "../../core/paths.ts"
import { personAsked } from "../../core/run/person-asked.ts"
import { registerProject } from "../../core/task/store.ts"
import { type Ctx, err, type Result } from "../../ctx.ts"
import type { RunNowResult } from "../../factory-contracts.ts"
import { liveLock } from "../../server/lock.ts"
import { askForRound, type ShownTrigger } from "./factory-trigger-round.ts"
import { sayingIt } from "./factory-trigger-words.ts"

const WORDS_HOLD_MS = 12 * 3_600_000

/** Null: the person said yes to this one round. */
async function askOnce(
  ctx: Ctx,
  trigger: ShownTrigger,
  asked: string | undefined,
): Promise<Result<unknown> | null> {
  const { ref, spec, automation } = trigger
  if (spec.background) return askForRound(ctx, trigger, asked, "once")
  const local = await readLocalAutomationRecord(ctx, ref, ref.factoryId, automation.id)
  const alone = Object.keys(spec.automations).length === 1
  const allowed = await personAsked(ctx, {
    quote: asked,
    what: "starts a trigger that is off",
    says: sayingIt("once", { id: automation.id, factoryId: ref.factoryId, alone }),
    // The words that started one round start no second.
    since: Math.max(local?.askedAt ?? 0, ctx.clock.now() - WORDS_HOLD_MS),
  })
  return allowed.ok ? null : allowed
}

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
  const isOn = isOnFor(local, { spec, definitionDigest: treeDigest })
  const reply = isOn ? null : await askOnce(ctx, trigger, asked)
  if (reply) return reply
  const repo = await resolveRepo(ctx)
  if (repo.ok) await registerProject(ctx, repo.data)
  const yes = isOn ? null : { digest: treeDigest, since: local?.askedAt ?? null }
  const result = await runAutomationNow(
    ctx,
    { ref, checkoutRoot, automationId: automation.id },
    yes,
  )
  const states = await listAutomationRuntimeStates(ctx, {
    ...{ ref, checkoutRoot, spec },
    definitionDigest: treeDigest,
  })
  const now = states.find(({ automationId }) => automationId === automation.id)
  const waits = now ? waitWords(now) : null
  const data = {
    trigger: `${ref.factoryId} ${automation.id}`,
    run: result.run,
    started: result.started,
    state: result.state,
    next_at: iso(now?.nextRunAt ?? null),
    last: iso(now?.lastTickAt ?? null),
    timezone: now?.timezone ?? "UTC",
    next: [await nextWords(ctx, result, ref.factoryId), waits].filter(Boolean).join(". "),
  }
  // An agent reads this answer, so it is JSON in every terminal.
  return { ok: true, data, terminalText: JSON.stringify(data, null, 2) }
}
