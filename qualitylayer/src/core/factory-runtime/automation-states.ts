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
import { given } from "../factory/document-values.ts"
import { ownValue } from "../own-value.ts"
import { detectAutomationOverlap, onlyReports } from "./automation-overlap.ts"
import { readAutomationRuns } from "./automation-runs.ts"
import { schedulesOf } from "./automation-tick.ts"
import { nextSlot } from "./due-slots.ts"
import { githubEventOf } from "./github-event-names.ts"
import { signedInLogin } from "./github-events.ts"
import {
  type LocalAutomationToggleRecord,
  readLocalAutomationRecord,
  setLocalAutomationRecord,
} from "./local-state.ts"
import type { FrozenCopy } from "./local-state-shape.ts"
import { openChange } from "./open-change.ts"
import { dropLeftCopies, holdingCopies } from "./round-copies.ts"
import { freeze } from "./round-frozen.ts"
import { entryKey, readSchedulerState, type StoredAutomationEntry } from "./scheduler-state.ts"
import { triggerRows } from "./trigger-rows.ts"

/** A factory as one checkout holds it now; `definitionDigest` is the digest of its own files. */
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

/** Whether anyone but the person signed in to `gh` is left out of its events. */
const asksForLogin = ({ from, triggers }: FactoryAutomationDef): boolean =>
  from === undefined && triggers.some((trigger) => githubEventOf(trigger) !== null)

/** Its schedules and events here, and when the next one is due; null while it is switched off. */
async function whenOf(
  ctx: Ctx,
  auto: FactoryAutomationDef,
  {
    checkoutRoot,
    spec,
    enabled,
  }: Pick<FactoryAtCheckout, "checkoutRoot" | "spec"> & { enabled: boolean },
) {
  const now = ctx.clock.now()
  const { timezone = "UTC" } = spec
  const login = asksForLogin(auto) ? await signedInLogin(ctx, checkoutRoot, true) : undefined
  const schedules = schedulesOf(auto, timezone)
  return {
    timezone,
    nextRunAt: enabled && schedules ? nextSlot(schedules, now) : null,
    triggers: triggerRows(auto, { timezone, now, enabled, login }),
  }
}

/** The switch as this computer holds it, and whether the person's yes was for an earlier definition. */
function consentOf(
  local: LocalAutomationToggleRecord | null,
  { spec, definitionDigest }: Pick<FactoryAtCheckout, "definitionDigest" | "spec">,
) {
  const enabledLocally = local?.enabledLocally === true
  const consentedDefinitionDigest = local?.consentedDefinitionDigest ?? null
  return {
    enabledLocally,
    consentedDefinitionDigest,
    consentStale:
      enabledLocally &&
      (consentedDefinitionDigest !== definitionDigest ||
        (spec.background === true && !local.frozen)),
  }
}

function countersOf(stored: StoredAutomationEntry | undefined) {
  const errors = [stored?.events?.error, stored?.lastError].filter(Boolean)
  return {
    noOpCountSinceLastDispatch: stored?.noOpCountSinceLastDispatch ?? 0,
    missedTicksCoalesced: stored?.missedTicksCoalesced ?? 0,
    expiredSlotsSkipped: stored?.expiredSlotsSkipped ?? 0,
    ...(errors.length > 0 ? { lastError: errors.join("\n") } : {}),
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
  const schedulerState = await readSchedulerState(ctx, ref.projectId)
  const items: LocalAutomationRuntimeState[] = []
  const runs = (await readAutomationRuns(ctx, ref.projectId)).reverse()

  for (const auto of Object.values(spec.automations)) {
    const local = await readLocalAutomationRecord(ctx, ref, ref.factoryId, auto.id)
    const stored = schedulerState.entries[entryKey(ref, auto.id)]
    const consent = consentOf(local, { spec, definitionDigest })
    const reports = !spec.background && onlyReports(auto, spec)
    const overlapWarning = reports
      ? undefined
      : await detectAutomationOverlap(ctx, checkoutRoot, auto, local?.overlapResolution)
    items.push({
      ref,
      automationId: auto.id,
      latestRun: runs.find((run) => isRunOf(run, ref, auto.id)),
      ...consent,
      hostRunning,
      ...(await whenOf(ctx, auto, { checkoutRoot, spec, enabled: consent.enabledLocally })),
      ...given({
        waitsFor:
          stored && consent.enabledLocally && schedulesOf(auto)
            ? await openChange(ctx, checkoutRoot, stored)
            : undefined,
      }),
      lastTickAt: stored?.lastTickAt ?? null,
      lastOutcome: effectiveOutcome(
        { ...consent, overlapWarning },
        stored?.events?.error ? "failed" : stored?.lastOutcome,
      ),
      ...countersOf(stored),
      ...(overlapWarning ? { overlapWarning } : {}),
    })
  }
  return items
}

/**
 * Switches one automation here. The person's yes holds for exactly the factory as it is now, and the
 * commands of one that acts by itself run in a copy of the repository made at that moment.
 */
export async function setAutomationLocallyEnabled(
  ctx: Ctx,
  factory: FactoryAtCheckout,
  { automationId, enabled }: { automationId: string; enabled: boolean },
): Promise<LocalAutomationRuntimeState | null> {
  const { ref, checkoutRoot, spec, definitionDigest } = factory
  if (!ownValue(spec.automations, automationId)) return null
  const trigger = { ref, checkoutRoot, automationId }
  const write = async (frozen?: FrozenCopy) =>
    setLocalAutomationRecord(ctx, ref, ref.factoryId, automationId, {
      enabledLocally: enabled,
      consentedDefinitionDigest: enabled ? definitionDigest : null,
      frozen,
      ...(enabled ? { enabledAt: ctx.clock.now() } : { once: undefined }),
      // Switched on again later, it is shown again first.
      shown: undefined,
    })
  if (enabled && spec.background)
    await holdingCopies(ctx, ref.projectId, async () => write(await freeze(ctx, trigger)))
  else await write()
  await dropLeftCopies(ctx, ref.projectId)
  const states = await listAutomationRuntimeStates(ctx, factory)
  return states.find((s) => s.automationId === automationId) ?? null
}
