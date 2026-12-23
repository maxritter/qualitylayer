import { createHash } from "node:crypto"
import type { DesignModel } from "../design/schema.ts"
import type { MakeKitPrdRecord, PrdDocument, ProductDoc } from "./schema.ts"

export type MakekitChange = {
  id: string
  title: string
  state: "new" | "changed" | "local" | "conflict" | "missing"
  before?: string
  after?: string
}

export type Entry = { value: unknown; title: string }
export const collections = ["components", "flows", "screens"] as const
function canonical(value: unknown): string {
  return JSON.stringify(value, (_key, item: unknown) => {
    if (item === null || Array.isArray(item) || typeof item !== "object") return item
    return Object.fromEntries(Object.entries(item).sort(([a], [b]) => a.localeCompare(b)))
  })
}
export const hash = (value: unknown) => createHash("sha256").update(canonical(value)).digest("hex")

function excerpt(id: string, value: unknown): string | undefined {
  if (value === undefined) return undefined
  if (id.startsWith("prd/")) {
    const { item, story } = value as {
      item: MakeKitPrdRecord
      story?: PrdDocument["stories"][number]
    }
    return story
      ? [story.title, story.summary, ...story.acceptanceCriteria].join("\n").slice(0, 3200)
      : item.body.trim().slice(0, 3200)
  }
  if (typeof value === "string") return value.slice(0, 3200)
  return JSON.stringify(value, null, 2).slice(0, 3200)
}

type CollectInput = {
  product: ProductDoc | null
  principles: string
  model: DesignModel
  prd: PrdDocument
  initiatives: { id: string; name: string }[]
  research: { id: string; title: string; kind: string }[]
  initialized: boolean
  hasDesign?: boolean
}

export function collect({
  product,
  principles,
  model,
  prd,
  initiatives,
  research,
  initialized,
  hasDesign = initialized,
}: CollectInput): Map<string, Entry> {
  const entries = new Map<string, Entry>()
  const put = (id: string, value: unknown, title: string) => entries.set(id, { value, title })
  if (product) {
    const { goals, personas, brief, productPrinciples, designRules, targetUsers, ...identity } =
      product
    put("product", identity, product.name)
    put("brief", { brief, targetUsers }, "Product brief")
    put("goals", goals, "Product goals")
    put("personas", personas, "Personas")
    put("product-principles", productPrinciples, "Product principles")
    put("design-rules", designRules, "Design rules")
  }
  if (initialized) put("principles", principles, "Principles")
  if (hasDesign) {
    put("tokens", model.tokens, "Design tokens")
    put("fixtures", model.fixtures, "Design fixtures")
  }
  for (const kind of collections)
    for (const [id, value] of Object.entries(model[kind])) put(`${kind}/${id}`, value, value.name)
  for (const initiative of initiatives)
    put(`initiative/${initiative.id}`, initiative, initiative.name)
  for (const entry of research) put(`research/${entry.id}`, entry, entry.title)
  for (const item of prd.records ?? []) {
    const title = (item.body.trim().split("\n")[0] ?? "").replace(/^#\s+/, "")
    const story = prd.stories.find((candidate) => candidate.id === item.id)
    put(`prd/${item.id}`, { item, ...(story ? { story } : {}) }, title || item.id)
  }
  return entries
}

/** How an incoming record relates to the last import (`base`) and to what is here now (`local`). */
function changeState(source: string, local: string | undefined, base: string | undefined) {
  if (local === undefined && base === undefined) return "new"
  if (source === base) return "local"
  return local === base ? "changed" : "conflict"
}

export function compareEntries(
  incoming: Map<string, Entry>,
  local: Map<string, Entry>,
  base: Record<string, string>,
): MakekitChange[] {
  const changes: MakekitChange[] = []
  for (const [id, item] of incoming) {
    const current = local.get(id)
    const sourceHash = hash(item.value)
    const localHash = current ? hash(current.value) : undefined
    if (sourceHash === localHash) continue
    changes.push({
      id,
      title: item.title,
      state: changeState(sourceHash, localHash, base[id]),
      before: excerpt(id, current?.value),
      after: excerpt(id, item.value),
    })
  }
  for (const id of Object.keys(base)) {
    const current = local.get(id)
    if (!incoming.has(id) && current) changes.push({ id, title: current.title, state: "missing" })
  }
  return changes
}
