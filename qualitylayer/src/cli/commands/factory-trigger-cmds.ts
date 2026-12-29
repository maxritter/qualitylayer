// `qualitylayer factory triggers [<ref>] | on | off | try <ref> <id>`: what a factory does by itself on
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
import { personAsked } from "../../core/run/person-asked.ts"
import { type Ctx, err, type Result } from "../../ctx.ts"
import type { LocalAutomationRuntimeState } from "../../factory-contracts.ts"
import { liveLock } from "../../server/lock.ts"
import { repoAt } from "./factory-control-cmds.ts"
import { strictArgs } from "./shared.ts"

const bad = (message: string) => err({ code: "bad_args", message })

export const TRIGGERS_USAGE =
  'qualitylayer factory triggers [<ref>] | triggers on <ref> <id> --asked "<the person\'s words>" | triggers off <ref> <id> | triggers try <ref> <id> [--event <file>] [--json]   (try is a dry run and changes nothing; the words for on name the trigger)'

const NOT_RUNNING = "QualityLayer is not running, so none runs now: qualitylayer app ensure"
/** What people call one, in the App and in triggers.mdx. */
const TRIGGER_WORDS = ["trigger", "triggers", "automation", "automations", "schedule"]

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
  return [
    `${state.ref.factoryId}  ${state.automationId}  ${switched}`,
    last,
    ...(state.nextRunAt === null ? [] : [`next ${at(state.nextRunAt)}`]),
    ...(state.lastError ? [state.lastError] : []),
    ...(state.overlapWarning ? [state.overlapWarning.detail] : []),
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
  const known = Object.keys(loaded.spec.automations)
  if (!known.includes(id))
    throw new Error(
      `${loaded.spec.id} has no trigger "${id}". It has: ${known.join(", ") || "none"}.`,
    )
  return loaded
}

async function tryTrigger(named: Named): Promise<Result<unknown>> {
  const { spec } = await withTrigger(named)
  const event = named.event === undefined ? undefined : await readEvent(named.ctx, named.event)
  const data = simulateAutomationTrigger(spec, named.id, event)
  const lead = data.matched ? "It would start now." : "It would do nothing now."
  return { ok: true, data, terminalText: `${lead} Nothing was changed. ${data.summary}` }
}

/** From then on it works without anyone, so an agent switches it on only with the person's own words. */
async function triggerOn(named: Named): Promise<Result<unknown>> {
  const { ctx, id, asked } = named
  const { ref, spec } = await withTrigger(named)
  const factory = ref.factoryId.split("/").at(-1) ?? ref.factoryId
  const alone = Object.keys(spec.automations).length === 1
  const allowed = await personAsked(ctx, {
    quote: asked,
    what: "switches a trigger on",
    says: {
      each: [TRIGGER_WORDS, alone ? [id, factory] : [id]],
      such: `Switch on the trigger ${id} of ${factory}.`,
    },
  })
  return allowed.ok ? switchTo(named, true) : allowed
}

async function switchTo(named: Named, enabled: boolean): Promise<Result<unknown>> {
  const { ctx, place, id } = named
  const { ref, spec, treeDigest } = await withTrigger(named)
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
    terminalText: `${id} is ${enabled ? "on" : "off"} on this computer.${waits}`,
  }
}

const ACTIONS = new Map([
  ["on", triggerOn],
  ["off", (named: Named) => switchTo(named, false)],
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
    (event !== undefined && first !== "try") || (asked !== undefined && first !== "on")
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
