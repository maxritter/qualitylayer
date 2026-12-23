import { readFile } from "node:fs/promises"
import type { ProductGoal, ProductPersona } from "../../core/product/schema.ts"
import {
  readProductWorkspace,
  syncProductAgentDocs,
  updateProductDocs,
} from "../../core/product/store.ts"
import { chooseProductDesign } from "../../core/product/workspace-actions.ts"
import { err, ok, type Result } from "../../ctx.ts"
import type { ProductCmdCtx } from "./product-subcommands.ts"

const bad = (message: string): Result<never> => err({ code: "bad_args", message })

const DOC_FIELD_MAP: Record<string, string> = {
  brief: "brief",
  designRules: "designRules",
  productPrinciples: "productPrinciples",
  principles: "principlesMd",
  targetUsers: "targetUsers",
}

async function readJsonArg(raw: string): Promise<Result<unknown>> {
  const text = raw.startsWith("@") ? await readFile(raw.slice(1), "utf8") : raw
  try {
    return ok(JSON.parse(text))
  } catch {
    return bad("Expected valid JSON (or @file.json)")
  }
}

async function docGet(root: string, mode: string): Promise<Result<unknown>> {
  const loaded = await readProductWorkspace(root)
  if (!loaded.ok) return loaded
  return ok(
    mode === "agent"
      ? { revision: loaded.data.revision, ...loaded.data.agentDocs }
      : {
          revision: loaded.data.revision,
          product: loaded.data.product,
          principles: loaded.data.principles,
          principlesMd: loaded.data.principlesMd,
          agentDocsStale: loaded.data.agentDocs.stale,
        },
  )
}

async function docSet(pc: ProductCmdCtx, docRest: string[]): Promise<Result<unknown>> {
  const field =
    (typeof pc.parsed.flags.field === "string" ? pc.parsed.flags.field : docRest[0]) ?? ""
  const mapped = Object.hasOwn(DOC_FIELD_MAP, field) ? DOC_FIELD_MAP[field] : undefined
  if (!mapped && field !== "goals" && field !== "design") {
    return bad(
      "doc set requires field: brief | designRules | productPrinciples | principles | targetUsers | goals | design",
    )
  }
  const rawVal =
    typeof pc.parsed.flags.file === "string"
      ? await readFile(pc.parsed.flags.file, "utf8")
      : typeof pc.parsed.flags.value === "string"
        ? pc.parsed.flags.value
        : docRest.slice(1).join(" ")
  if (field === "goals") return goalsSet(pc, rawVal)
  if (field === "design") return chooseProductDesign(pc.root, rawVal.trim(), pc.ifMatch)
  return updateProductDocs(pc.root, { [mapped as string]: rawVal }, pc.ifMatch)
}

const isGoal = (value: unknown): value is ProductGoal => {
  const { goal, measure } = (value ?? {}) as Record<string, unknown>
  return typeof goal === "string" && goal.trim() !== "" && typeof measure === "string"
}

/** The whole list, as the PRD shows it; a goal keeps its `id` when the list names it. */
async function goalsSet(pc: ProductCmdCtx, raw: string): Promise<Result<unknown>> {
  const goals = await readJsonArg(raw)
  if (!goals.ok) return goals
  if (!Array.isArray(goals.data) || !goals.data.every(isGoal))
    return bad('doc set goals expects a JSON array: [{"goal":"<outcome>","measure":"<how>"}]')
  return updateProductDocs(pc.root, { goals: goals.data }, pc.ifMatch)
}

export async function cmdProductDoc(pc: ProductCmdCtx): Promise<Result<unknown>> {
  const [action, ...docRest] = pc.parsed.positional
  if (action === "get") return docGet(pc.root, docRest[0] === "agent" ? "agent" : "human")
  if (action === "set") return docSet(pc, docRest)
  if (action === "sync-agent") return syncProductAgentDocs(pc.root)
  return bad("usage: qualitylayer product doc <get|set|sync-agent>")
}

async function personasList(root: string): Promise<Result<unknown>> {
  const loaded = await readProductWorkspace(root)
  if (!loaded.ok) return loaded
  return ok({ revision: loaded.data.revision, personas: loaded.data.product.personas })
}

async function personasSet(pc: ProductCmdCtx): Promise<Result<unknown>> {
  const raw =
    typeof pc.parsed.flags.file === "string"
      ? `@${pc.parsed.flags.file}`
      : (pc.parsed.positional[1] ?? "")
  const jsonRes = await readJsonArg(raw)
  if (!jsonRes.ok) return jsonRes
  if (!Array.isArray(jsonRes.data)) return bad("personas set expects a JSON array")
  return updateProductDocs(pc.root, { personas: jsonRes.data as ProductPersona[] }, pc.ifMatch)
}

export async function cmdProductPersonas(pc: ProductCmdCtx): Promise<Result<unknown>> {
  const [action] = pc.parsed.positional
  if (action === "list" || action === undefined) return personasList(pc.root)
  if (action === "set") return personasSet(pc)
  return bad("usage: qualitylayer product personas <list|set>")
}
