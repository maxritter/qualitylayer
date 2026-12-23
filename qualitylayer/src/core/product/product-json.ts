import { isSafeId } from "../design/schema.ts"
import type { ProductDoc, ProductGoal, ProductPersona } from "./schema.ts"

/** Derive initial structured personas from MakeKit's `targetUsers` Markdown when `personas[]` is omitted. */
function personasFromTargetUsers(targetUsers: string): ProductPersona[] {
  const sections = targetUsers.split(/^##\s+/m).slice(1)
  return sections
    .map((block, idx) => {
      const lines = block.trim().split("\n")
      const name = (lines[0] ?? "").trim()
      const context = lines.slice(1).join(" ").trim()
      const slug = name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "_")
        .replace(/^_|_$/g, "")
      return {
        id: `per_${slug || idx + 1}`,
        name,
        context,
        goals: [],
        needs: [],
        painPoints: [],
      }
    })
    .filter((p) => p.name !== "")
}

const text = (value: unknown) => (typeof value === "string" ? value : "")

const texts = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((item) => typeof item === "string") : []

function personaGoals(p: ProductPersona) {
  if (Array.isArray(p.goals)) return texts(p.goals)
  return typeof p.goal === "string" ? [p.goal] : []
}

function normalizePersona(p: ProductPersona): ProductPersona {
  return {
    id: p.id,
    name: p.name,
    context: text(p.context),
    goals: personaGoals(p),
    needs: texts(p.needs),
    painPoints: texts(p.painPoints),
    ...(typeof p.goal === "string" ? { goal: p.goal } : {}),
    ...(Array.isArray(p.dimensions) ? { dimensions: p.dimensions } : {}),
    ...(Array.isArray(p.research?.basedOn)
      ? { research: { basedOn: texts(p.research.basedOn) } }
      : {}),
  }
}

function normalizePersonas(raw: unknown, targetUsers: string): ProductPersona[] {
  if (!Array.isArray(raw) || raw.length === 0) return personasFromTargetUsers(targetUsers)
  return (raw as ProductPersona[])
    .filter((p) => p && isSafeId(p.id) && typeof p.name === "string")
    .map(normalizePersona)
}

function normalizeGoals(raw: unknown): ProductGoal[] {
  if (!Array.isArray(raw)) return []
  return (raw as Record<string, unknown>[])
    .filter((g) => g && typeof g.goal === "string")
    .map((g, i) => ({
      id: typeof g.id === "string" && isSafeId(g.id) ? g.id : `gol_${i + 1}`,
      goal: String(g.goal),
      measure: text(g.measure),
    }))
}

function optionalFields(obj: Record<string, unknown>) {
  const { defaultMasterId, defaultDesignArtifact, prdLanguage } = obj
  const { principlesConfirmed, principlesVersion } = obj
  return {
    ...(isSafeId(defaultMasterId) ? { defaultMasterId } : {}),
    ...(isSafeId(defaultDesignArtifact) ? { defaultDesignArtifact } : {}),
    ...(typeof prdLanguage === "string" ? { prdLanguage } : {}),
    ...(typeof principlesConfirmed === "boolean" ? { principlesConfirmed } : {}),
    ...(typeof principlesVersion === "number" ? { principlesVersion } : {}),
  }
}

/** Parse and normalize a Product JSON object (MakeKit v1 compatible: optional `v` and `personas[]`). */
export function parseProductJson(
  raw: unknown,
): { ok: true; data: ProductDoc } | { ok: false; message: string } {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return { ok: false, message: "product.json must be a JSON object" }
  }
  const obj = raw as Record<string, unknown>
  if (obj.v !== undefined && obj.v !== 1) {
    return { ok: false, message: `unsupported product.json version ${String(obj.v)}` }
  }
  const name = text(obj.name).trim()
  if (name === "") return { ok: false, message: "product.json requires a non-empty name" }
  const targetUsers = text(obj.targetUsers)
  return {
    ok: true,
    data: {
      v: 1,
      id: isSafeId(obj.id) ? obj.id : "prd_default",
      name,
      brief: text(obj.brief),
      goals: normalizeGoals(obj.goals),
      productPrinciples: text(obj.productPrinciples),
      designRules: text(obj.designRules),
      targetUsers,
      personas: normalizePersonas(obj.personas, targetUsers),
      ...optionalFields(obj),
    },
  }
}
