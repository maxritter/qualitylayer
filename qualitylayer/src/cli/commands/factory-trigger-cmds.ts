// `qualitylayer factory triggers [<ref>] | on | off | run | try <ref> <id>`: what a factory does by itself on
// this computer.

import { resolve } from "node:path"
import {
  canonicalFactoryId,
  discoverFactoriesForCheckout,
  loadFactoryForCheckout,
} from "../../core/factory/discovery.ts"
import {
  listAutomationRuntimeStates,
  setAutomationLocallyEnabled,
  simulateAutomationTrigger,
} from "../../core/factory-runtime/inbound-scheduler.ts"
import { timeWords } from "../../core/factory-runtime/schedule-words.ts"
import { waitWords } from "../../core/factory-runtime/trigger-rows.ts"
import { ownValue } from "../../core/own-value.ts"
import { resolveRepo } from "../../core/paths.ts"
import { personAsked } from "../../core/run/person-asked.ts"
import { registerProject } from "../../core/task/store.ts"
import { type Ctx, err, type Result } from "../../ctx.ts"
import type { LocalAutomationRuntimeState, TriggerRow } from "../../factory-contracts.ts"
import { liveLock } from "../../server/lock.ts"
import { repoAt } from "./factory-control-cmds.ts"
import { askForRound } from "./factory-trigger-round.ts"
import { runNow } from "./factory-trigger-run.ts"
import { sayingIt } from "./factory-trigger-words.ts"
import { strictArgs } from "./shared.ts"

const bad = (message: string) => err({ code: "bad_args", message })

export const TRIGGERS_USAGE =
  'qualitylayer factory triggers [<ref>] | triggers on <ref> <id> --asked "<the person\'s words>" | triggers off <ref> <id> | triggers run <ref> <id> [--asked "<the person\'s words>"] | triggers try <ref> <id> [--event <file>] [--json]   (on shows first what a background factory does without asking and switches it on once the person said yes to that; for any other, the words name the trigger. run starts one round now: one that is on needs no words, one that is off needs the person\'s, and stays off. try is a dry run and changes nothing)'

const NOT_RUNNING = "QualityLayer is not running, so none runs now: qualitylayer app ensure"

type Place = { projectId: string; checkoutId: string; root: string }

async function loadAt(ctx: Ctx, place: Place, id: string) {
  const ref = { ...place, factoryId: canonicalFactoryId(id) }
  const loaded = await loadFactoryForCheckout(ctx, place.root, ref)
  const { projectId, checkoutId, factoryId } = ref
  return { ...loaded, ref: { projectId, checkoutId, factoryId } }
}

const at = (time: number | null) => (time === null ? null : new Date(time).toISOString())

function stateLine(state: LocalAutomationRuntimeState): string {
  const switched = !state.enabledLocally
    ? "off"
    : state.consentStale
      ? "on, but the factory changed since: it waits until the person switches it on again"
      : "on"
  const last = state.latestRun
    ? `last run ${at(state.latestRun.createdAt)} (${state.latestRun.status})`
    : state.lastTickAt === null
      ? "never ran here"
      : `last checked ${at(state.lastTickAt)} (${state.lastOutcome})`
  const waits = waitWords(state)
  const head = [
    `${state.ref.factoryId}  ${state.automationId}  ${switched}`,
    last,
    ...(state.lastError ? [state.lastError] : []),
    ...(state.overlapWarning ? [state.overlapWarning.detail] : []),
    ...(waits === null ? [] : [waits]),
  ].join(" · ")
  return [head, ...state.triggers.map((row) => `  ${rowLine(row, state.timezone)}`)].join("\n")
}

/** One schedule or event: its words, when it comes next there, and who may start it. */
function rowLine({ words, nextRunAt, who }: TriggerRow, timeZone: string): string {
  return [
    words,
    ...(nextRunAt === null ? [] : [`next ${timeWords(nextRunAt, timeZone)}`]),
    ...(who ? [who] : []),
  ].join(" · ")
}

async function listTriggers(ctx: Ctx, place: Place, id?: string): Promise<Result<unknown>> {
  const ids = id
    ? [id]
    : (await discoverFactoriesForCheckout(ctx, place.root, place.projectId)).entries.map(
        (entry) => entry.id,
      )
  const running = (await liveLock(ctx)) !== null
  const items: LocalAutomationRuntimeState[] = []
  for (const each of ids) {
    const { ref, spec, treeDigest } = await loadAt(ctx, place, each)
    items.push(
      ...(await listAutomationRuntimeStates(
        ctx,
        { ref, checkoutRoot: place.root, spec, definitionDigest: treeDigest },
        running,
      )),
    )
  }
  const lines = items.map(stateLine)
  if (!running && items.some((item) => item.enabledLocally)) lines.push(NOT_RUNNING)
  return {
    ok: true,
    data: { items },
    terminalText: lines.length > 0 ? lines.join("\n") : "No triggers.",
  }
}

async function readEvent(ctx: Ctx, file: string): Promise<Record<string, unknown>> {
  const path = resolve(ctx.env.cwd(), file)
  if (!(await ctx.fs.exists(path))) throw new Error(`No file at ${file}.`)
  const event: unknown = JSON.parse(await ctx.fs.readFile(path))
  if (typeof event !== "object" || event === null || Array.isArray(event))
    throw new Error("The event file holds one JSON object.")
  return event as Record<string, unknown>
}

type Named = {
  ctx: Ctx
  place: Place
  ref: string
  id: string
  event: string | undefined
  asked: string | undefined
}

/** The factory at `ref`, once it has the trigger `id`. */
async function withTrigger({ ctx, place, ref, id }: Named) {
  const loaded = await loadAt(ctx, place, ref)
  const automation = ownValue(loaded.spec.automations, id)
  const known = Object.keys(loaded.spec.automations)
  if (!automation)
    throw new Error(
      `${loaded.spec.id} has no trigger "${id}". It has: ${known.join(", ") || "none"}.`,
    )
  return { ...loaded, automation }
}

type Trigger = Awaited<ReturnType<typeof withTrigger>>

async function tryTrigger(named: Named): Promise<Result<unknown>> {
  const { spec } = await withTrigger(named)
  const event = named.event === undefined ? undefined : await readEvent(named.ctx, named.event)
  const data = simulateAutomationTrigger(spec, named.id, event)
  const lead = data.matched ? "It would start now." : "It would do nothing now."
  return { ok: true, data, terminalText: `${lead} Nothing was changed. ${data.summary}` }
}

/** From then on it works without anyone, so an agent switches it on only with the person's own words. */
async function triggerOn(named: Named): Promise<Result<unknown>> {
  const { ctx, place, id, asked } = named
  const loaded = await withTrigger(named)
  const { ref, spec } = loaded
  if (spec.background) {
    const reply = await askForRound(ctx, { ...loaded, checkoutRoot: place.root }, asked)
    return reply ?? switchTo(named, true, loaded)
  }
  const alone = Object.keys(spec.automations).length === 1
  const allowed = await personAsked(ctx, {
    quote: asked,
    what: "switches a trigger on",
    says: sayingIt("on", { id, factoryId: ref.factoryId, alone }),
  })
  return allowed.ok ? switchTo(named, true, loaded) : allowed
}

async function switchTo(
  { ctx, place, id }: Named,
  enabled: boolean,
  { ref, spec, treeDigest }: Trigger,
): Promise<Result<unknown>> {
  // The scheduler looks only into projects it knows.
  const repo = enabled ? await resolveRepo(ctx) : null
  if (repo?.ok) await registerProject(ctx, repo.data)
  const item = await setAutomationLocallyEnabled(
    ctx,
    { ref, checkoutRoot: place.root, spec, definitionDigest: treeDigest },
    { automationId: id, enabled },
  )
  const hostRunning = (await liveLock(ctx)) !== null
  const waits = enabled && !hostRunning ? ` ${NOT_RUNNING}` : ""
  return {
    ok: true,
    data: { item: { ...item, hostRunning } },
    terminalText: `${id} is switched ${enabled ? "on" : "off"} for this computer.${waits}`,
  }
}

const ACTIONS = new Map([
  ["on", triggerOn],
  ["off", async (named: Named) => switchTo(named, false, await withTrigger(named))],
  [
    "run",
    async (named: Named) =>
      runNow(
        named.ctx,
        { ...(await withTrigger(named)), checkoutRoot: named.place.root },
        named.asked,
      ),
  ],
  ["try", tryTrigger],
])

export async function handleTriggers(ctx: Ctx, args: string[]): Promise<Result<unknown>> {
  const parsed = strictArgs(args, TRIGGERS_USAGE, { values: ["event", "asked"], max: 3 })
  if (!parsed.ok) return parsed
  const { words, values } = parsed.data
  const [first = "", ref, id] = words
  const { event, asked } = values
  const action = ACTIONS.get(first)
  const complete = action ? Boolean(ref && id) : words.length < 2
  const misplaced =
    (event !== undefined && first !== "try") ||
    (asked !== undefined && first !== "on" && first !== "run")
  if (!complete || misplaced) return bad(`usage: ${TRIGGERS_USAGE}`)
  const here = await repoAt(ctx)
  if (!here.ok) return here
  try {
    return action && ref && id
      ? await action({ ctx, place: here.data, ref, id, event, asked })
      : await listTriggers(ctx, here.data, first || undefined)
  } catch (cause) {
    return bad(cause instanceof Error ? cause.message : String(cause))
  }
}
