// Wires the resume after a plan-limit reset (core/limits/resume.ts) into the server: the run
// registry for what runs exist and where their session records are, the host connection for the
// message, Settings for whether it is allowed, the file watcher for when a run's events change, and
// the status reads (core/live/read.ts) for a stop no event followed: a stop they find is planned at
// once, and a record they met before it was quiet has the pages read again when it is.

import { readConfig } from "../core/config.ts"
import { requireAdmission } from "../core/licensing-client/admission.ts"
import { LimitResume, realTimers, type Timers } from "../core/limits/resume.ts"
import { observeLimitRechecks, observeLimitStops } from "../core/live/read.ts"
import { nativeSessionFile } from "../core/run/control.ts"
import { listRuns, readRun } from "../core/run/registry.ts"
import { sendToRun } from "../core/run/send-message.ts"
import type { Ctx } from "../ctx.ts"
import type { Hub } from "./watch.ts"

/** The resume of this server: `changed` tells the page a plan or its outcome changed. */
export function limitResume(ctx: Ctx, changed: () => void): LimitResume {
  return new LimitResume(ctx, {
    readRun: (id) => readRun(ctx.home, id),
    listRuns: () => listRuns(ctx.home),
    transcript: (run) => nativeSessionFile(ctx, run),
    send: async (run, message) => {
      await requireAdmission(ctx)
      await sendToRun(ctx, run, message)
    },
    enabled: async () => (await readConfig(ctx)).limits.resumeAfterReset,
    changed,
  })
}

const RUN_OF_PATH = /[\\/]runs[\\/]([^\\/]+)[\\/]/

/** Hear when a run's files change; arm what an earlier server planned. Returns what ends both. */
export function startLimitResume(resume: LimitResume, hub: Hub): () => void {
  const unobserve = hub.observe((event) => {
    const run =
      event.type === "run-changed" && event.path ? RUN_OF_PATH.exec(event.path)?.[1] : undefined
    if (run !== undefined) resume.observe(run)
  })
  // A stop the App's or `status`'s read finds first (no event came after it) is planned at once.
  const unheard = observeLimitStops((run) => void resume.check(run).catch(() => {}))
  const unchecked = limitRechecks(hub)
  void resume.start().catch(() => {})
  return () => {
    unchecked()
    unheard()
    unobserve()
    resume.dispose()
  }
}

/**
 * A record a page read before it was quiet long enough is looked at again when it is: one timer
 * per record, moved to the latest moment, then the pages are told to read again. A stopped agent
 * writes nothing more, so without this its limit would show only at the next unrelated event.
 */
export function limitRechecks(
  hub: Pick<Hub, "publishClients">,
  timers: Timers = realTimers,
): () => void {
  const waiting = new Map<string, { at: number; handle: unknown }>()
  const stop = observeLimitRechecks((record, inMs) => {
    const at = Date.now() + inMs + RECHECK_MARGIN_MS
    const held = waiting.get(record)
    if (held !== undefined && held.at >= at) return
    if (held !== undefined) timers.clear(held.handle)
    const handle = timers.set(at - Date.now(), () => {
      waiting.delete(record)
      hub.publishClients({ type: "live-changed" })
    })
    waiting.set(record, { at, handle })
  })
  return () => {
    stop()
    for (const { handle } of waiting.values()) timers.clear(handle)
    waiting.clear()
  }
}

/** The pages read a moment after the record turns quiet, never just before. */
const RECHECK_MARGIN_MS = 1_000
