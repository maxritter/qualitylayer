// Each automation's state on this computer, for Studio's Automations tab and the command line, and its
// local switch.

import type { Ctx } from "../../ctx.ts"
import type {
  AutomationRun,
  FactoryAutomationDef,
  FactoryRef,
  FactorySpec,
  LocalAutomationRuntimeState,
} from "../../factory-contracts.ts"
import { detectAutomationOverlap, onlyReports } from "./automation-overlap.ts"
import { readAutomationRuns } from "./automation-runs.ts"
import {
  type LocalAutomationToggleRecord,
  readLocalAutomationRecord,
  setLocalAutomationRecord,
} from "./local-state.ts"
import { entryKey, readSchedulerState, type StoredAutomationEntry } from "./scheduler-state.ts"
import { nextUtcOccurrence } from "./utc-cron.ts"

/** A factory as one checkout holds it now. */
export type FactoryAtCheckout = {
  ref: FactoryRef
  checkoutRoot: string
  spec: FactorySpec
  definitionDigest: string
}

/** What the switch, the consent and another watcher make of an automation, before its last tick counts. */
function effectiveOutcome(
  state: Pick<LocalAutomationRuntimeState, "enabledLocally" | "consentStale" | "overlapWarning">,
  last: LocalAutomationRuntimeState["lastOutcome"] | undefined,
): LocalAutomationRuntimeState["lastOutcome"] {
  if (!state.enabledLocally) return "paused"
  if (state.consentStale) return "blocked-consent"
  if (state.overlapWarning?.resolution === "keep-existing") return "suppressed-overlap"
  return last ?? "idle"
}

/** When its schedule fires next; null when it has none or is switched off here. */
function nextRunOf(auto: FactoryAutomationDef, enabledLocally: boolean, now: number) {
  const cronUtc = auto.triggers.find((t) => t.schedule?.cronUtc)?.schedule?.cronUtc
  return enabledLocally && cronUtc ? nextUtcOccurrence(cronUtc, now) : null
}

/** The switch as this computer holds it, and whether the person's yes was for an earlier definition. */
function consentOf(local: LocalAutomationToggleRecord | null, definitionDigest: string) {
  const enabledLocally = local?.enabledLocally === true
  const consentedDefinitionDigest = local?.consentedDefinitionDigest ?? null
  return {
    enabledLocally,
    consentedDefinitionDigest,
    consentStale: enabledLocally && consentedDefinitionDigest !== definitionDigest,
  }
}

function countersOf(stored: StoredAutomationEntry | undefined) {
  return {
    noOpCountSinceLastDispatch: stored?.noOpCountSinceLastDispatch ?? 0,
    missedTicksCoalesced: stored?.missedTicksCoalesced ?? 0,
    expiredSlotsSkipped: stored?.expiredSlotsSkipped ?? 0,
    ...(stored?.lastError ? { lastError: stored.lastError } : {}),
  }
}

const isRunOf = (run: AutomationRun, ref: FactoryRef, automationId: string): boolean =>
  run.factoryId === ref.factoryId &&
  run.checkoutId === ref.checkoutId &&
  run.automationId === automationId

/** Build the redacted `LocalAutomationRuntimeState` DTOs for Studio's Automations tab. */
export async function listAutomationRuntimeStates(
  ctx: Ctx,
  { ref, checkoutRoot, spec, definitionDigest }: FactoryAtCheckout,
  hostRunning = true,
): Promise<LocalAutomationRuntimeState[]> {
  const now = ctx.clock.now()
  const schedulerState = await readSchedulerState(ctx, ref.projectId)
  const items: LocalAutomationRuntimeState[] = []
  const runs = (await readAutomationRuns(ctx, ref.projectId)).reverse()

  for (const auto of Object.values(spec.automations)) {
    const local = await readLocalAutomationRecord(ctx, ref, ref.factoryId, auto.id)
    const stored = schedulerState.entries[entryKey(ref, auto.id)]
    const consent = consentOf(local, definitionDigest)
    const overlapWarning = onlyReports(auto, spec)
      ? undefined
      : await detectAutomationOverlap(ctx, checkoutRoot, auto, local?.overlapResolution)
    items.push({
      ref,
      automationId: auto.id,
      latestRun: runs.find((run) => isRunOf(run, ref, auto.id)),
      ...consent,
      hostRunning,
      nextRunAt: nextRunOf(auto, consent.enabledLocally, now),
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
      lastTickAt: stored?.lastTickAt ?? null,
      lastOutcome: effectiveOutcome({ ...consent, overlapWarning }, stored?.lastOutcome),
      ...countersOf(stored),
      ...(overlapWarning ? { overlapWarning } : {}),
    })
  }
  return items
}

/** Toggle local enablement for one automation, binding consent to `definitionDigest`. */
export async function setAutomationLocallyEnabled(
  ctx: Ctx,
  factory: FactoryAtCheckout,
  { automationId, enabled }: { automationId: string; enabled: boolean },
): Promise<LocalAutomationRuntimeState | null> {
  const { ref, spec, definitionDigest } = factory
  if (!Object.hasOwn(spec.automations, automationId)) return null
  await setLocalAutomationRecord(ctx, ref, ref.factoryId, automationId, {
    enabledLocally: enabled,
    consentedDefinitionDigest: enabled ? definitionDigest : null,
  })
  const states = await listAutomationRuntimeStates(ctx, factory)
  return states.find((s) => s.automationId === automationId) ?? null
}
