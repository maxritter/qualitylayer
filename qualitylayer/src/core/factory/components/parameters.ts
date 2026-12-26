// The parameters a component or factory declares (`params:` / `x-qualitylayer.parameters`).
import type { FactoryParameterChoice, FactoryParameterDef } from "../../../factory-contracts.ts"
import { fieldsOfType, isRecord, stringOr } from "../plain-record.ts"

/** A choice that is neither a string nor an object is left to the schema's diagnostic. */
function parseChoice(raw: unknown): FactoryParameterChoice[] {
  if (typeof raw === "string") return [{ value: raw }]
  if (!isRecord(raw)) return []
  return [
    {
      value: String(raw.value ?? ""),
      ...fieldsOfType(raw, "string", ["label", "icon", "description"]),
    },
  ]
}

type TypedPart =
  | { type: "enum"; choices: FactoryParameterChoice[]; default: string }
  | { type: "boolean"; default: boolean }
  | { type: "number"; default: number; min?: number; max?: number; step?: number }
  | { type: "string"; default: string; maxLength?: number; pattern?: string }

/** What each parameter type adds to the common fields; null leaves the parameter out. */
const TYPE_READERS: Readonly<
  Record<string, (raw: Readonly<Record<string, unknown>>) => TypedPart | null>
> = {
  enum: (raw) =>
    Array.isArray(raw.choices)
      ? {
          type: "enum",
          choices: raw.choices.flatMap(parseChoice),
          default: String(raw.default ?? ""),
        }
      : null,
  boolean: (raw) => ({ type: "boolean", default: Boolean(raw.default) }),
  number: (raw) => ({
    type: "number",
    default: Number(raw.default ?? 0),
    ...fieldsOfType(raw, "number", ["min", "max", "step"]),
  }),
  string: (raw) => ({
    type: "string",
    default: String(raw.default ?? ""),
    ...fieldsOfType(raw, "number", ["maxLength"]),
    ...fieldsOfType(raw, "string", ["pattern"]),
  }),
}

function parseParameterDef(id: string, raw: Record<string, unknown>): FactoryParameterDef | null {
  const common = {
    id,
    ...fieldsOfType(raw, "string", ["label", "description"]),
    scope: (raw.scope === "preset" ? "preset" : "task") as "task" | "preset",
    locked: raw.locked === true,
    advanced: raw.advanced === true,
    ...fieldsOfType(raw, "string", ["stage", "group"]),
    ...(Array.isArray(raw.supersededBy) ? { supersededBy: raw.supersededBy.map(String) } : {}),
  }
  const type = stringOr(raw.type, "")
  const typed = Object.hasOwn(TYPE_READERS, type) ? TYPE_READERS[type]?.(raw) : null
  return typed ? { ...common, ...typed } : null
}

export function parseParameterDefs(
  rawParams: unknown,
): Readonly<Record<string, FactoryParameterDef>> {
  if (!isRecord(rawParams)) return {}
  const result: Record<string, FactoryParameterDef> = {}
  for (const [id, raw] of Object.entries(rawParams)) {
    const def = isRecord(raw) ? parseParameterDef(id, raw) : null
    if (def) result[id] = def
  }
  return result
}
