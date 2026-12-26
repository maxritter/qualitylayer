// Tier 1 primitives: text (prose), key-rows, bullets, numbered, callout.

import { AlertTriangleIcon, CheckCircle2Icon, InfoIcon, XCircleIcon } from "lucide-react"
import type { ReactElement } from "react"
import type {
  ComponentIntent,
  RenderColumn,
  RenderNode,
  RenderTone,
} from "../../../factory-contracts.ts"
import { readItemField, resolvePointer } from "../pointer.ts"
import { formatRenderValue } from "../render-value.ts"
import { resolvePrimitiveIcon } from "./icons.tsx"

export type PrimitiveRenderProps = {
  data: unknown
  onIntent?: (intent: ComponentIntent) => void
  readOnly?: boolean
}

export function renderFormattedCell(
  value: unknown,
  format: RenderColumn["format"],
  onIntent?: (intent: ComponentIntent) => void,
  readOnly?: boolean,
): ReactElement | string {
  const formatted = formatRenderValue(value, format)
  if (formatted === "") return "—"
  if (format === "file" && onIntent && !readOnly) {
    return (
      <button
        type="button"
        className="cp-file-link"
        onClick={() => onIntent({ intent: "open-file", path: formatted })}
      >
        <code>{formatted}</code>
      </button>
    )
  }
  if (format === "code" || format === "file") return <code className="cp-code">{formatted}</code>
  if (format === "state") {
    const tone = stateTone(formatted)
    return (
      <span className="cp-state-chip" data-tone={tone}>
        {formatted}
      </span>
    )
  }
  return formatted
}

export function stateTone(state: string): RenderTone {
  const normalized = state.trim().toLowerCase()
  if (/^(pass|passed|done|ok|ready|approved|clear|active|true)$/.test(normalized)) return "pass"
  if (/^(fail|failed|error|blocked|critical|high|stopped)$/.test(normalized)) return "fail"
  if (
    /^(warn|warning|pending|waiting|needs|unavailable|unverified|drifted|medium)$/.test(normalized)
  )
    return "warn"
  if (/^(info|running|in-progress|checking|building|open)$/.test(normalized)) return "info"
  return "neutral"
}

export function TextPrimitive({
  node,
  data,
}: {
  node: Extract<RenderNode, { as: "text" }>
  data: unknown
}): ReactElement | null {
  const raw = resolvePointer(data, node.from)
  const text = typeof raw === "string" ? raw : formatRenderValue(raw)
  if (text.trim() === "") return null
  const paragraphs = text
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean)
  return (
    <div className="cp-prose" data-primitive="text">
      {paragraphs.map((paragraph, idx) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: static paragraphs split from one string
        <p key={idx}>{paragraph}</p>
      ))}
    </div>
  )
}

type KeyRow = { key: string; label: string; value: unknown; format?: RenderColumn["format"] }

/** Nothing recorded; zero and false are recorded values. */
export function isBlank(value: unknown): boolean {
  return value === undefined || value === null || value === ""
}

function declaredKeyRows(item: object, columns: readonly RenderColumn[]): KeyRow[] {
  return columns
    .map((col) => ({
      key: `${col.field}:${col.label}`,
      label: col.label,
      value: readItemField(item, col.field),
      format: col.format,
    }))
    .filter((row) => !isBlank(row.value))
}

function listedKeyRows(entries: readonly unknown[]): KeyRow[] {
  return entries.flatMap((entry, i) => {
    if (!entry || typeof entry !== "object") return []
    const record = entry as Record<string, unknown>
    const label = String(record.label ?? record.key ?? "")
    const value = record.value ?? record.text ?? ""
    return label === "" && value === "" ? [] : [{ key: `${i}:${label}`, label, value }]
  })
}

function keyRowsOf(raw: object, columns: readonly RenderColumn[] | undefined): KeyRow[] {
  if (columns && columns.length > 0) return declaredKeyRows(raw, columns)
  if (Array.isArray(raw)) return listedKeyRows(raw)
  return Object.entries(raw)
    .filter(([, value]) => !isBlank(value))
    .map(([key, value]) => ({ key, label: key, value }))
}

export function KeyRowsPrimitive({
  node,
  data,
  onIntent,
  readOnly,
}: {
  node: Extract<RenderNode, { as: "key-rows" }>
} & PrimitiveRenderProps): ReactElement | null {
  const raw = resolvePointer(data, node.from)
  if (raw === null || typeof raw !== "object") return null
  const rows = keyRowsOf(raw, node.rows)
  if (rows.length === 0) return null
  return (
    <dl className="cp-key-rows" data-primitive="key-rows">
      {rows.map((row) => (
        <div key={row.key} className="cp-key-row">
          <dt>{row.label}</dt>
          <dd>{renderFormattedCell(row.value, row.format, onIntent, readOnly)}</dd>
        </div>
      ))}
    </dl>
  )
}

export function ListPrimitive({
  node,
  data,
}: {
  node: Extract<RenderNode, { as: "bullets" | "numbered" }>
  data: unknown
}): ReactElement | null {
  const raw = resolvePointer(data, node.from)
  if (!Array.isArray(raw) || raw.length === 0) return null
  const items = raw
    .map((entry, idx) => ({
      key: `${idx}`,
      text: formatRenderValue(readItemField(entry, node.field)),
    }))
    .filter((entry) => entry.text.trim() !== "")
  if (items.length === 0) return null
  if (node.as === "numbered") {
    return (
      <ol className="cp-numbered" data-primitive="numbered">
        {items.map((item) => (
          <li key={item.key}>{item.text}</li>
        ))}
      </ol>
    )
  }
  return (
    <ul className="cp-bullets" data-primitive="bullets">
      {items.map((item) => (
        <li key={item.key}>{item.text}</li>
      ))}
    </ul>
  )
}

const CALLOUT_DEFAULT_ICON = {
  neutral: InfoIcon,
  info: InfoIcon,
  pass: CheckCircle2Icon,
  warn: AlertTriangleIcon,
  fail: XCircleIcon,
} satisfies Record<RenderTone, typeof InfoIcon>

export function CalloutPrimitive({
  node,
  data,
}: {
  node: Extract<RenderNode, { as: "callout" }>
  data: unknown
}): ReactElement | null {
  const raw = resolvePointer(data, node.from)
  const text = typeof raw === "string" ? raw : formatRenderValue(raw)
  if (text.trim() === "") return null
  const tone: RenderTone = node.tone ?? "neutral"
  const Icon = resolvePrimitiveIcon(node.icon) ?? CALLOUT_DEFAULT_ICON[tone]
  return (
    <div className="cp-callout" data-primitive="callout" data-tone={tone} role="note">
      <Icon className="cp-callout-icon size-4 shrink-0" aria-hidden="true" />
      <p className="cp-callout-body">{text}</p>
    </div>
  )
}
