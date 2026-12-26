// `{{path}}` in a part's properties, filled from the design's fixtures and the component around it.

import { own } from "./component-support.ts"

export type Properties = Record<string, unknown>

/** What can stand inside a longer text; a list or an object there prints nothing. */
const PRINTED_TYPES: ReadonlySet<string> = new Set(["string", "number", "boolean"])

function dataValue(context: Properties, path: string): unknown {
  let value: unknown = context
  for (const key of path.split(".")) {
    if (typeof value !== "object" || value === null) return undefined
    value = own(value as Properties, key)
  }
  return value
}

const BINDING = /\{\{\s*([\w.-]+)\s*\}\}/g

function bindValue(value: unknown, context: Properties): unknown {
  if (typeof value === "string") {
    const exact = /^\{\{\s*([\w.-]+)\s*\}\}$/.exec(value)
    if (exact?.[1]) return dataValue(context, exact[1]) ?? ""
    return value.replace(BINDING, (_match, path: string) => {
      const replacement = dataValue(context, path)
      return PRINTED_TYPES.has(typeof replacement) ? String(replacement) : ""
    })
  }
  if (Array.isArray(value)) return value.map((item) => bindValue(item, context))
  if (typeof value === "object" && value !== null)
    return boundProperties(value as Properties, context)
  return value
}

export function boundProperties(props: Properties, context: Properties): Properties {
  return Object.fromEntries(
    Object.entries(props).map(([key, value]) => [key, bindValue(value, context)]),
  )
}
