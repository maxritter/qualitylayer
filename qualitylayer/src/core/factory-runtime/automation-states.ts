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
import { isOther, noteGithub, startsByLogin } from "./automation-events.ts"
import { detectAutomationOverlap, onlyReports } from "./automation-overlap.ts"
import { readAutomationRuns } from "./automation-runs.ts"
import { nextSlot, schedulesOf } from "./due-slots.ts"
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
import { type Login, triggerRows } from "./trigger-rows.ts"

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

type WhenInput = Pick<FactoryAtCheckout, "spec"> & { enabled: boolean; login: Login }

/** Its schedules and events here, and when the next one is due; null while it is switched off. */
function whenOf(ctx: Ctx, auto: FactoryAutomationDef, { spec, enabled, login }: WhenInput) {
  const now = ctx.clock.now()
  const { timezone = "UTC" } = spec
  const schedules = schedulesOf(auto, timezone)
  return {
    timezone,
    nextRunAt: enabled && schedules ? nextSlot(schedules, now) : null,
    triggers: triggerRows(auto, { timezone, now, enabled, login }),
  }
}

/** Why the person's yes no longer covers what would run now; null while it does, or while it is off. */
function staleWords(
  local: LocalAutomationToggleRecord | null,
  { spec, definitionDigest }: Pick<FactoryAtCheckout, "definitionDigest" | "spec">,
  { login, atYes }: { login: Login; atYes: string | undefined },
): string | null {
  if (!local?.enabledLocally) return null
  if (isOther(login, atYes))
    return `gh is signed in as ${login} now, and your yes was for what ${atYes} does.`
  const covered =
    local.consentedDefinitionDigest === definitionDigest &&
    (spec.background !== true || local.frozen !== undefined)
  return covered ? null : "The factory changed since your yes."
}

function countersOf(stored: StoredAutomationEntry | undefined, stale: string | null) {
  const errors = [stale, stored?.events?.error, stored?.lastError].filter(Boolean)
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
    const login = startsByLogin({ automation: auto })
      ? await signedInLogin(ctx, checkoutRoot, true)
      : undefined
    const atYes = stored?.events?.login
    const stale = staleWords(local, { spec, definitionDigest }, { login, atYes })
    const consent = {
      enabledLocally: local?.enabledLocally === true,
      consentedDefinitionDigest: local?.consentedDefinitionDigest ?? null,
      consentStale: stale !== null,
    }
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
      ...whenOf(ctx, auto, { spec, enabled: consent.enabledLocally, login }),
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
      ...countersOf(stored, stale),
      ...(overlapWarning ? { overlapWarning } : {}),
    })
  }
  return items
}

/**
 * Switches one automation here. The person's yes holds for exactly the factory as it is now, and the
 * commands of one that acts by itself run in a copy of the repository made at that moment. Refused when
 * it listens to GitHub and that cannot be read: nobody could say what came before the yes.
 */
export async function setAutomationLocallyEnabled(
  ctx: Ctx,
  factory: FactoryAtCheckout,
  { automationId, enabled }: { automationId: string; enabled: boolean },
): Promise<LocalAutomationRuntimeState | null> {
  const { ref, checkoutRoot, spec, definitionDigest } = factory
  const automation = ownValue(spec.automations, automationId)
  if (!automation) return null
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
  if (enabled) await noteGithub(ctx, { ref, checkoutRoot, automation, definitionDigest, spec })
  if (enabled && spec.background)
    await holdingCopies(ctx, ref.projectId, async () => write(await freeze(ctx, trigger)))
  else await write()
  await dropLeftCopies(ctx, ref.projectId)
  const states = await listAutomationRuntimeStates(ctx, factory)
  return states.find((s) => s.automationId === automationId) ?? null
}
