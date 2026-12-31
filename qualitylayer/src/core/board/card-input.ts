import {
  type BoardAction,
  type BoardCard,
  type BoardContext,
  type BoardState,
  isContextKind,
} from "./types.ts"

export function required(value: unknown, label: string, max = 50000): string {
  if (typeof value !== "string" || !value.trim() || value.length > max || value.includes("\0"))
    throw Error(`Provide ${label} (1–${max} characters).`)
  return value.trim()
}
export function getCard(db: BoardState, id?: string) {
  const card = db.cards.find((c) => c.id === id)
  if (!card) throw Error("Choose an existing card in this project.")
  return card
}
export function validateSource(input: BoardContext): BoardContext {
  if (!input || !isContextKind(input.kind)) throw Error("Choose a supported context type.")
  const entry: BoardContext = { kind: input.kind, text: required(input.text, "context") }
  for (const k of ["source", "ref", "section", "revision"] as const)
    if (input[k] !== undefined) entry[k] = required(input[k], k, 1024)
  if (entry.kind === "link" && entry.ref) throw Error("Paste a link as text.")
  if (entry.kind === "link" && !/^https?:\/\//i.test(entry.text))
    throw Error("Provide an HTTP or HTTPS link.")
  return entry
}

export function validatePriority(value: string): BoardCard["priority"] {
  if (value !== "high" && value !== "normal" && value !== "low")
    throw Error("Priority must be high, normal or low.")
  return value
}

/** A version or a topic; an empty one takes the label away. */
export function validateLabel(value: string | null): string | undefined {
  const label = value === null ? "" : value
  if (typeof label !== "string" || label.trim().length > 40 || /[\r\n\0]/.test(label.trim()))
    throw Error("A label is one line of at most 40 characters.")
  return label.trim() || undefined
}

const VALID_MACHINE_ID = /^[A-Za-z0-9._~-]{1,60}$/

export function validateMachine(value: string | null): string | undefined {
  if (value === null || value === "") return undefined
  if (typeof value !== "string" || !VALID_MACHINE_ID.test(value))
    throw Error("Choose a valid target machine.")
  return value
}

function validBranchName(name: string) {
  if (!name || name.length > 200 || name.startsWith("-")) return false
  return !name.includes("..") && !/[\0\s~^:?*[\]\\]/.test(name)
}

export function validateBranch(value: string | null): string | undefined {
  if (value === null || value === "") return undefined
  const trimmed = typeof value === "string" ? value.trim() : ""
  if (!validBranchName(trimmed)) throw Error("Choose a valid Git branch name.")
  return trimmed
}

export function validateFactoryChoice(
  value: BoardAction["factory"],
): BoardCard["factory"] | undefined {
  if (value === null || value === undefined) return undefined
  if (
    typeof value !== "object" ||
    typeof value.id !== "string" ||
    !/^[a-z0-9][a-z0-9/_-]{0,127}$/i.test(value.id)
  ) {
    throw Error("Choose a valid factory id.")
  }
  const params: Record<string, string | boolean | number> = {}
  if (value.parameters && typeof value.parameters === "object") {
    for (const [k, v] of Object.entries(value.parameters)) {
      if (typeof v === "string" || typeof v === "boolean" || typeof v === "number") params[k] = v
    }
  }
  return Object.keys(params).length > 0 ? { id: value.id, parameters: params } : { id: value.id }
}
