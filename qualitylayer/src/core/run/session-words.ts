// The person's words on their way into a session (`sessions send`): typed as their own message once
// its turn has ended, kept beside the run until then. Words belong to one generation, so a session
// that was stopped or started again never gets words meant for the one before.

import { createHash } from "node:crypto"
import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { requireAdmission } from "../licensing-client/admission.ts"
import { holdsApproval } from "../task/prompt-words.ts"
import { acceptedTurnBoundary, untouchedRun } from "./bind.ts"
import type { RunRecord } from "./contracts.ts"
import { LIMITS } from "./protocol.ts"
import { listRuns, readRun, runDir } from "./registry.ts"
import { sendToRun, typedMessage } from "./send-message.ts"

export type SessionWords = {
  id: string
  words: string
  generation: number
  at: number
  /** `unconfirmed`: written to the session, whose host did not say it took them in. */
  state: "queued" | "delivered" | "unconfirmed" | "dropped"
  /** The session's event count at delivery: the next words wait for a turn that ends after it. */
  sequence?: number
}

const KEPT = 32
/** A session nobody has typed into yet takes a message this long after its first event. */
const SETTLE_MS = 3000

const fileOf = (home: string, run: string) => join(runDir(home, run), "session-words.json")

async function readWords(ctx: Ctx, run: string): Promise<SessionWords[]> {
  try {
    const kept: unknown = JSON.parse(await ctx.fs.readFile(fileOf(ctx.home, run)))
    return Array.isArray(kept) ? (kept as SessionWords[]) : []
  } catch {
    return []
  }
}

const locked = <T>(ctx: Ctx, run: string, action: () => Promise<T>): Promise<T> =>
  ctx.fs.withLock(join(runDir(ctx.home, run), "session-words.lock"), action)

const write = (ctx: Ctx, run: string, words: readonly SessionWords[]) =>
  ctx.fs.atomicWrite(fileOf(ctx.home, run), JSON.stringify(words.slice(-KEPT)), { mode: 0o600 })

/** One message of the person's sent once to one session: asking again finds the same words. */
export const wordsId = (session: string, typedAt: number, words: string): string =>
  createHash("sha256")
    .update(JSON.stringify([session, typedAt, words]))
    .digest("hex")
    .slice(0, 32)

/** Why these words cannot be typed into an agent, or null. */
export function wordsProblem(words: string): string | null {
  // biome-ignore lint/suspicious/noControlCharactersInRegex: a control character is a key press there.
  if (/[\x00-\x08\x0b-\x1f\x7f]/.test(words)) return "The words hold a control character."
  if (/^\s*[/!]/.test(words))
    return "Words that begin with / or ! are a command to the agent. The person types those in its own window."
  if (holdsApproval(words))
    return "Words that approve are not passed on: they would approve what that session waits with. The person approves there or in the App."
  return Buffer.byteLength(typedMessage(words)) > LIMITS.inputBytes
    ? "The words are too long for one message."
    : null
}

/** Whether a message typed now starts the session's next turn, instead of landing in the one it is in. */
export function takesWords(run: RunRecord, now: number): boolean {
  if (run.status !== "running" || run.agent === "other" || !run.nativeSession || run.handedOff)
    return false
  if (run.waitSince || run.terminalPrompt || run.startupPrompt) return false
  if (acceptedTurnBoundary(run)) return true
  const first = run.runEvents?.find((event) => event.generation === run.generation)
  return first !== undefined && untouchedRun(run) && now - Date.parse(first.at) >= SETTLE_MS
}

export function queueWords(
  ctx: Ctx,
  run: RunRecord,
  input: { id: string; words: string },
): Promise<SessionWords> {
  return locked(ctx, run.id, async () => {
    const kept = await readWords(ctx, run.id)
    const known = kept.find((entry) => entry.id === input.id && entry.generation === run.generation)
    if (known) return known
    const entry: SessionWords = {
      ...input,
      generation: run.generation,
      at: ctx.clock.now(),
      state: "queued",
    }
    await write(ctx, run.id, [...kept, entry])
    return entry
  })
}

/** Type the oldest waiting words when the session can take them; one message each turn. */
export function deliverWords(ctx: Ctx, id: string): Promise<void> {
  return locked(ctx, id, async () => {
    const kept = await readWords(ctx, id)
    const waiting = kept.filter((entry) => entry.state === "queued")
    const run = readRun(ctx.home, id)
    if (waiting.length === 0 || !run) return
    for (const entry of waiting) if (entry.generation !== run.generation) entry.state = "dropped"
    const next = waiting.find((entry) => entry.state === "queued")
    const typedAt = Math.max(...kept.map((entry) => entry.sequence ?? -1))
    if (next && (run.eventSequence ?? 0) > typedAt && takesWords(run, ctx.clock.now()))
      await typeWords(ctx, run, next, () => write(ctx, id, kept))
    await write(ctx, id, kept)
  })
}

async function typeWords(
  ctx: Ctx,
  run: RunRecord,
  entry: SessionWords,
  save: () => Promise<void>,
): Promise<void> {
  await requireAdmission(ctx)
  let written = false
  try {
    await sendToRun(ctx, run, entry.words, {
      strictFlush: true,
      beforeSend: async () => {
        const now = readRun(ctx.home, run.id)
        if (now?.generation !== run.generation || !takesWords(now, ctx.clock.now()))
          throw new Error("The session went on")
        // Saved before they are typed: a crash in between must never type them twice.
        Object.assign(entry, { state: "unconfirmed", sequence: now.eventSequence ?? 0 })
        written = true
        await save()
      },
    })
    entry.state = "delivered"
  } catch {
    if (!written) entry.state = "queued"
  }
}

/** Waits a moment for a session that is just coming up, then says where the words stand. */
export async function sendWords(
  ctx: Ctx,
  run: RunRecord,
  input: { id: string; words: string },
): Promise<SessionWords["state"]> {
  const queued = await queueWords(ctx, run, input)
  const end = Date.now() + SETTLE_MS + 500
  let state = queued.state
  while (state === "queued") {
    await deliverWords(ctx, run.id)
    state =
      (await readWords(ctx, run.id)).find((entry) => entry.id === input.id)?.state ?? "dropped"
    const now = readRun(ctx.home, run.id)
    if (Date.now() >= end || !now || !untouchedRun(now)) break
    await Bun.sleep(250)
  }
  return state
}

export const waitingWords = async (ctx: Ctx, run: RunRecord): Promise<number> =>
  (await readWords(ctx, run.id)).filter(
    ({ state, generation }) => state === "queued" && generation === run.generation,
  ).length

/** Runs whose words still wait: the server looks at them once as it starts. */
export async function runsWithWords(ctx: Ctx): Promise<string[]> {
  const waiting: string[] = []
  for (const run of listRuns(ctx.home)) if ((await waitingWords(ctx, run)) > 0) waiting.push(run.id)
  return waiting
}
