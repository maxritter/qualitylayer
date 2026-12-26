// RFC 6901 JSON Pointer resolver and item field reads for the QL Component Protocol v1.0.0 renderer.

export const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"])

/** Decode one RFC 6901 reference token (`~1` -> `/`, `~0` -> `~`). */
function decodePointerToken(token: string): string {
  return token.replace(/~1/g, "/").replace(/~0/g, "~")
}

/** Step into one container; forbidden, missing, and non-container steps read as `undefined`. */
function readToken(container: unknown, token: string): unknown {
  if (FORBIDDEN_KEYS.has(token)) return undefined
  if (Array.isArray(container)) {
    return /^(?:0|[1-9][0-9]*)$/.test(token) ? container[Number(token)] : undefined
  }
  if (container === null || typeof container !== "object") return undefined
  return Object.hasOwn(container, token) ? (container as Record<string, unknown>)[token] : undefined
}

/**
 * Resolve an RFC 6901 JSON Pointer against `data`.
 * Returns `undefined` when the pointer is malformed, crosses a non-object, or hits a forbidden key.
 */
export function resolvePointer(data: unknown, pointer: string): unknown {
  if (pointer === "") return data
  if (!pointer.startsWith("/")) return undefined
  return pointer
    .slice(1)
    .split("/")
    .map(decodePointerToken)
    .reduce<unknown>((container, token) => readToken(container, token), data)
}

/** Read a safe direct field from an item object, or support simple dotted/pointer fields. */
export function readItemField(item: unknown, field: string | undefined): unknown {
  if (field === undefined || field === "") return item
  if (field.startsWith("/")) return resolvePointer(item, field)
  return Array.isArray(item) ? undefined : readToken(item, field)
}

const EMPTY_VALUES = new Set<unknown>([null, undefined, false, 0, ""])

/** Evaluate a node's optional `when` RFC 6901 JSON Pointer for conditional rendering. */
export function evaluateWhen(data: unknown, when: string | undefined): boolean {
  if (when === undefined || when === "") return true
  const value = resolvePointer(data, when)
  if (EMPTY_VALUES.has(value)) return false
  if (Array.isArray(value)) return value.length > 0
  if (typeof value === "object") return Object.keys(value as Record<string, unknown>).length > 0
  return true
}
