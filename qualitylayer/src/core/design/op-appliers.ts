// What each DesignOp does to the draft model. `ops.ts` applies a batch of them atomically.

import { err, ok, type Result } from "../../ctx.ts"
import { DESIGN_OPS } from "./op-guide.ts"
import { type DesignModel, type DesignOp, isSafeId } from "./schema.ts"

const bad = (message: string): Result<never> => err({ code: "bad_args", message })

/** The record's own entry: ids such as `constructor` or `__proto__` never reach inherited members. */
function own<T>(record: Record<string, T>, id: unknown): T | undefined {
  return typeof id === "string" && Object.hasOwn(record, id) ? record[id] : undefined
}

/** A safe id that is also usable as a record key (`__proto__` would replace the prototype). */
const isKeyId = (id: unknown): id is string => isSafeId(id) && !(id in Object.prototype)

type Entry = { id: string }
/** One of the model's collections, with the word a refusal calls its entries by. */
type Entries<T extends Entry> = { record: Record<string, T>; noun: string }

const screens = (model: DesignModel) => ({ record: model.screens, noun: "screen" })
const flows = (model: DesignModel) => ({ record: model.flows, noun: "flow" })
const components = (model: DesignModel) => ({ record: model.components, noun: "component" })

const missing = ({ noun }: { noun: string }, id: string) => bad(`${noun} "${id}" does not exist`)

function addEntry<T extends Entry>({ record, noun }: Entries<T>, entry: T): Result<void> {
  if (!isKeyId(entry?.id)) return bad(`invalid ${noun} id "${String(entry?.id)}"`)
  record[entry.id] = structuredClone(entry)
  return ok(undefined)
}

function updateEntry<T extends Entry>(
  entries: Entries<T>,
  id: string,
  patch: Partial<Omit<T, "id">>,
): Result<void> {
  const cur = own(entries.record, id)
  if (!cur) return missing(entries, id)
  entries.record[id] = { ...cur, ...structuredClone(patch), id: cur.id }
  return ok(undefined)
}

function deleteEntry<T extends Entry>(entries: Entries<T>, id: string): Result<void> {
  if (!own(entries.record, id)) return missing(entries, id)
  delete entries.record[id]
  return ok(undefined)
}

/** The list with this item at its end, in place of an earlier one of the same id. */
const withItem = <T extends Entry>(list: readonly T[] | undefined, item: T): T[] => [
  ...(list ?? []).filter(({ id }) => id !== item.id),
  structuredClone(item),
]

type Appliers = {
  [Name in DesignOp["op"]]: (
    model: DesignModel,
    op: Extract<DesignOp, { op: Name }>,
  ) => Result<void>
}

const APPLIERS: Appliers = {
  addScreen: (model, op) => addEntry(screens(model), op.screen),
  updateScreen: (model, op) => updateEntry(screens(model), op.id, op.patch),
  deleteScreen: (model, op) => deleteEntry(screens(model), op.id),
  setMaster(model, { screenId, masterId }) {
    const cur = own(model.screens, screenId)
    if (!cur) return missing(screens(model), screenId)
    if (masterId === null) delete cur.masterId
    else cur.masterId = masterId
    return ok(undefined)
  },
  addFlow: (model, op) => addEntry(flows(model), op.flow),
  updateFlow: (model, op) => updateEntry(flows(model), op.id, op.patch),
  deleteFlow: (model, op) => deleteEntry(flows(model), op.id),
  addComponent: (model, op) => addEntry(components(model), op.component),
  updateComponent: (model, op) => updateEntry(components(model), op.id, op.patch),
  deleteComponent: (model, op) =>
    isSafeId(op.id) ? deleteEntry(components(model), op.id) : missing(components(model), op.id),
  addVariant(model, { screenId, variant }) {
    const cur = own(model.screens, screenId)
    if (!cur) return missing(screens(model), screenId)
    if (!isSafeId(variant?.id)) return bad(`invalid variant id "${String(variant?.id)}"`)
    cur.variants = withItem(cur.variants, variant)
    return ok(undefined)
  },
  setHotspot(model, { screenId, hotspot }) {
    const cur = own(model.screens, screenId)
    if (!cur) return missing(screens(model), screenId)
    if (!isSafeId(hotspot?.id)) return bad(`invalid hotspot id "${String(hotspot?.id)}"`)
    cur.hotspots = withItem(cur.hotspots, hotspot)
    return ok(undefined)
  },
  setTokens(model, op) {
    const tokens = structuredClone(op.tokens)
    model.tokens = op.replace === true ? tokens : { ...model.tokens, ...tokens }
    return ok(undefined)
  },
}

/** Applies one operation to `model`, or says why it does not fit. */
export function applyOneOp(model: DesignModel, op: DesignOp): Result<void> {
  const apply = own<(model: DesignModel, op: never) => Result<void>>(APPLIERS, op.op)
  if (!apply)
    return bad(
      `unknown design op "${String(op.op)}"; use ${DESIGN_OPS.join(", ")} (qualitylayer design apply --help shows their fields)`,
    )
  return apply(model, op as never)
}
