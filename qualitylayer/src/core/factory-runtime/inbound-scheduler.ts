// Durable inbound factory automation scheduler:
// - 0-token read-only delta adapter against persisted cursor (0 LLM tokens / 0 noise on no-op)
// - Nonce-tagged untrusted-input envelope around all external forge/issue text
// - Real 5-field UTC cron engine with persisted UTC watermark sleep coalescing (<= 1 catch-up,
//   skip past `maxLatenessSeconds`, ignore clock rollbacks)
// - Cross-source PR effect claim ledger (`prepared | sending | confirmed | unknown`) keyed WITHOUT
//   `factoryId` so two factories or legacy PR watch never duplicate outward side effects
// - `.claude/scheduled_tasks.json` & legacy PR watch overlap guard (default `"keep-existing"`)
// - Zero idle child-process spawns when no automation is locally enabled & consented!

import type { Ctx } from "../../ctx.ts"
import {
  dispatchInboundAutomationTask,
  type InboundDispatchCallback,
} from "./automation-dispatch.ts"
import { tickAutomationOnce } from "./automation-tick.ts"
import {
  currentDefinition,
  enabledAndConsented,
  enabledAutomations,
  knownProjectIds,
} from "./enabled-automations.ts"
import { readFactoriesLocalState } from "./local-state.ts"

export {
  dispatchInboundAutomationTask,
  type InboundDispatchCallback,
} from "./automation-dispatch.ts"
export { detectAutomationOverlap } from "./automation-overlap.ts"
export { simulateAutomationTrigger } from "./automation-simulator.ts"
export { listAutomationRuntimeStates, setAutomationLocallyEnabled } from "./automation-states.ts"
export { tickAutomationOnce } from "./automation-tick.ts"
export { evaluateUtcWatermark } from "./cron-watermark.ts"
export {
  claimPrEffect,
  updatePrEffectState,
} from "./pr-effect-ledger.ts"
export { wrapUntrustedInboundEvent } from "./untrusted-event.ts"
export { nextUtcOccurrence, parseUtcCron } from "./utc-cron.ts"

/**
 * Cheap read-only check for `idle-rule.ts`: true ONLY when at least one project has a locally
 * enabled inbound factory automation on this computer. Spawns ZERO child processes!
 */
export async function hasEnabledInboundAutomations(ctx: Ctx): Promise<boolean> {
  for (const projectId of await knownProjectIds(ctx)) {
    try {
      const state = await readFactoriesLocalState(ctx, projectId)
      const records = Object.values(state.checkouts).flatMap((c) => Object.values(c.automations))
      if (records.some(enabledAndConsented)) return true
    } catch {
      // Ignore unreadable project entries.
    }
  }
  return false
}

/**
 * Execute one safe 0-token tick across every project that has locally enabled, consented inbound
 * factory automations. Spawns ZERO processes when no automation is active.
 */
export async function tickAllEnabledInboundAutomations(
  ctx: Ctx,
  onDispatch: InboundDispatchCallback = (event) => dispatchInboundAutomationTask(ctx, event),
): Promise<{ ticked: number; dispatched: number }> {
  const total = { ticked: 0, dispatched: 0 }
  const projectIds = await knownProjectIds(ctx)
  if (projectIds.length === 0) return total
  const { factoryEngine } = await import("../factory/index.ts")
  for (const projectId of projectIds) {
    try {
      for await (const enabled of enabledAutomations(ctx, projectId)) {
        const definition = await currentDefinition(ctx, factoryEngine, enabled)
        if (definition === null) continue
        const { ref, checkoutRoot } = enabled
        const res = await tickAutomationOnce(ctx, { ref, checkoutRoot, ...definition, onDispatch })
        total.ticked += 1
        total.dispatched += res.dispatched
      }
    } catch {
      // One bad project never stops other enabled inbound automations.
    }
  }
  return total
}

/**
 * Start the durable inbound factory automation background loop cleanly in `serve-runtime.ts`.
 * Resource-budget invariant: when no local automation is enabled & consented, each tick checks ONLY
 * in-memory / local JSON presence and spawns ZERO child processes (`git`, `gh`, `bkt`, etc.) and
 * emits ZERO SSE events!
 */
export function startInboundFactoryScheduler(
  ctx: Ctx,
  options: {
    intervalMs?: number
    onActiveTick?: () => Promise<void>
  } = {},
): () => void {
  const intervalMs = Math.max(15_000, options.intervalMs ?? 60_000)
  let stopped = false
  let running = false
  const timer = setInterval(() => {
    if (stopped || running) return
    running = true
    void (async () => {
      try {
        if (!(await hasEnabledInboundAutomations(ctx))) return
        if (options.onActiveTick) await options.onActiveTick()
      } catch {
        // Transient I/O error retried next interval.
      } finally {
        running = false
      }
    })()
  }, intervalMs)
  if (typeof timer.unref === "function") timer.unref()
  return () => {
    stopped = true
    clearInterval(timer)
  }
}
