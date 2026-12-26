// RFC 6901 JSON Pointers into component data. Browser-safe.
import { isRecord } from "./plain-record.ts"

const NOT_FOUND = { found: false, value: undefined } as const

/** The item or own field one pointer token names inside `current`. */
function childAt(current: unknown, token: string): { found: boolean; value: unknown } {
  if (Array.isArray(current)) {
    const index = /^(0|[1-9][0-9]*)$/.test(token) ? Number(token) : current.length
    return index < current.length ? { found: true, value: current[index] } : NOT_FOUND
  }
  if (isRecord(current) && Object.hasOwn(current, token)) {
    return { found: true, value: current[token] }
  }
  return NOT_FOUND
}

/** Resolve an RFC 6901 JSON Pointer safely against `data` without prototype traversal. */
export function resolveJsonPointer(
  data: unknown,
  pointer: string,
): { found: boolean; value: unknown } {
  if (pointer === "") return { found: true, value: data }
  if (!pointer.startsWith("/")) return NOT_FOUND
  let current: unknown = data
  for (const raw of pointer.slice(1).split("/")) {
    const child = childAt(current, raw.replace(/~1/g, "/").replace(/~0/g, "~"))
    if (!child.found) return NOT_FOUND
    current = child.value
  }
  return { found: true, value: current }
}
