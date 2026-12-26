// The label and value pairs a key-rows node lists: declared by its columns, listed as items, or the
// object's own fields.

import type { RenderColumn } from "../../factory-contracts.ts"
import { FORBIDDEN_KEYS, readItemField } from "./pointer.ts"
import { formatRenderValue } from "./render-value.ts"

type KeyRow = [label: string, value: string]

function declaredKeyRows(value: object, rows: readonly RenderColumn[]): KeyRow[] {
  return rows
    .map(
      (row): KeyRow => [row.label, formatRenderValue(readItemField(value, row.field), row.format)],
    )
    .filter(([, text]) => text !== "")
}

function listedKeyRows(items: readonly unknown[]): KeyRow[] {
  return items
    .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === "object")
    .map(
      (item): KeyRow => [
        String(item.label ?? item.key ?? ""),
        String(item.value ?? item.text ?? ""),
      ],
    )
    .filter(([label, text]) => label !== "" || text !== "")
}

function ownKeyRows(value: object): KeyRow[] {
  return Object.entries(value)
    .filter(([key]) => !FORBIDDEN_KEYS.has(key))
    .map(([key, own]): KeyRow => [key, formatRenderValue(own)])
}

function keyRowsOf(value: object, rows: readonly RenderColumn[] | undefined): KeyRow[] {
  if (rows && rows.length > 0) return declaredKeyRows(value, rows)
  return Array.isArray(value) ? listedKeyRows(value) : ownKeyRows(value)
}

export function keyRowsToMarkdown(
  value: unknown,
  rows: readonly RenderColumn[] | undefined,
): string {
  if (value === null || typeof value !== "object") return ""
  return keyRowsOf(value, rows)
    .map(([label, text]) => `- **${label}:** ${text}`)
    .join("\n")
}
