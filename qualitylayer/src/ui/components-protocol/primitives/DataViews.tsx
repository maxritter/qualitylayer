// Tier 1 primitives: table, cards, checklist, metrics-strip.

import {
  AlertTriangleIcon,
  CheckCircle2Icon,
  CircleDashedIcon,
  ClockIcon,
  XCircleIcon,
} from "lucide-react"
import type { ReactElement } from "react"
import type { RenderNode, RenderTone } from "../../../factory-contracts.ts"
import { readItemField, resolvePointer } from "../pointer.ts"
import { formatRenderValue } from "../render-value.ts"
import { resolvePrimitiveIcon } from "./icons.tsx"
import { nextKey } from "./keys.ts"
import {
  isBlank,
  type PrimitiveRenderProps,
  renderFormattedCell,
  stateTone,
} from "./TextAndLists.tsx"

const NUMERIC_FORMATS: ReadonlySet<string | undefined> = new Set([
  "number",
  "percent",
  "duration-ms",
  "bytes",
  "date",
])

function isNumericFormat(format: string | undefined): boolean {
  return NUMERIC_FORMATS.has(format)
}

export function TablePrimitive({
  node,
  data,
  onIntent,
  readOnly,
}: {
  node: Extract<RenderNode, { as: "table" }>
} & PrimitiveRenderProps): ReactElement | null {
  const raw = resolvePointer(data, node.from)
  if (!Array.isArray(raw) || raw.length === 0 || node.columns.length === 0) return null
  const keyCounts = new Map<string, number>()
  return (
    <div className="cp-table-wrap" data-primitive="table">
      <table className="cp-table">
        <thead>
          <tr>
            {node.columns.map((col) => (
              <th
                key={`${col.field}:${col.label}`}
                data-align={col.align ?? (isNumericFormat(col.format) ? "end" : "start")}
              >
                {col.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {raw.map((row) => {
            const rowKey =
              node.rowId !== undefined
                ? formatRenderValue(readItemField(row, node.rowId))
                : node.columns
                    .map((col) => formatRenderValue(readItemField(row, col.field)))
                    .join("|")
            const reactKey = nextKey(keyCounts, rowKey || "row")
            const selectable = Boolean(node.rowId && rowKey && onIntent && !readOnly)
            return (
              <tr
                key={reactKey}
                className={selectable ? "cp-table-row-interactive" : undefined}
                onClick={
                  selectable
                    ? () => onIntent?.({ intent: "select-item", itemId: rowKey })
                    : undefined
                }
              >
                {node.columns.map((col) => (
                  <td
                    key={`${col.field}:${col.label}`}
                    data-align={col.align ?? (isNumericFormat(col.format) ? "end" : "start")}
                    data-numeric={isNumericFormat(col.format) ? "true" : undefined}
                  >
                    {renderFormattedCell(
                      readItemField(row, col.field),
                      col.format,
                      onIntent,
                      readOnly,
                    )}
                  </td>
                ))}
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

type CardSpec = Extract<RenderNode, { as: "cards" }>["card"]

/** A card's icon and tone name either a field of the item or the value itself. */
function fieldOrLiteral(item: unknown, name: string | undefined): string | undefined {
  return name ? formatRenderValue(readItemField(item, name)) || name : undefined
}

function CardContent({
  card,
  item,
  title,
  body,
  onIntent,
  readOnly,
}: { card: CardSpec; item: unknown; title: string; body: string } & Pick<
  PrimitiveRenderProps,
  "onIntent" | "readOnly"
>): ReactElement {
  const Icon = resolvePrimitiveIcon(fieldOrLiteral(item, card.icon))
  const meta = (card.meta ?? [])
    .map((col) => ({ col, value: readItemField(item, col.field) }))
    .filter((entry) => !isBlank(entry.value))
  return (
    <>
      <div className="cp-card-head">
        {Icon ? <Icon className="cp-card-icon size-3.5 shrink-0" aria-hidden="true" /> : null}
        <span className="cp-card-title">{title || "Untitled"}</span>
      </div>
      {body ? <p className="cp-card-body">{body}</p> : null}
      {meta.length > 0 ? (
        <dl className="cp-card-meta">
          {meta.map(({ col, value }) => (
            <div key={`${col.field}:${col.label}`}>
              <dt>{col.label}</dt>
              <dd>{renderFormattedCell(value, col.format, onIntent, readOnly)}</dd>
            </div>
          ))}
        </dl>
      ) : null}
    </>
  )
}

export function CardsPrimitive({
  node,
  data,
  onIntent,
  readOnly,
}: {
  node: Extract<RenderNode, { as: "cards" }>
} & PrimitiveRenderProps): ReactElement | null {
  const raw = resolvePointer(data, node.from)
  if (!Array.isArray(raw) || raw.length === 0) return null
  const keyCounts = new Map<string, number>()
  return (
    <div className="cp-cards" data-primitive="cards">
      {raw.map((item) => {
        const title = formatRenderValue(readItemField(item, node.card.title))
        const body = node.card.body ? formatRenderValue(readItemField(item, node.card.body)) : ""
        const tone = stateTone(fieldOrLiteral(item, node.card.tone) ?? "neutral")
        const itemId =
          node.rowId !== undefined ? formatRenderValue(readItemField(item, node.rowId)) : ""
        const reactKey = nextKey(keyCounts, itemId || title || body || "card")
        const selectable = Boolean(itemId && onIntent && !readOnly)
        const content = (
          <CardContent
            card={node.card}
            item={item}
            title={title}
            body={body}
            onIntent={onIntent}
            readOnly={readOnly}
          />
        )

        if (selectable) {
          return (
            <button
              key={reactKey}
              type="button"
              className="cp-card cp-card-button"
              data-tone={tone}
              onClick={() => onIntent?.({ intent: "select-item", itemId })}
            >
              {content}
            </button>
          )
        }
        return (
          <article key={reactKey} className="cp-card" data-tone={tone}>
            {content}
          </article>
        )
      })}
    </div>
  )
}

function ChecklistIcon({ tone }: { tone: RenderTone }) {
  switch (tone) {
    case "pass":
      return (
        <CheckCircle2Icon
          className="cp-check-icon size-3.5 shrink-0"
          data-tone="pass"
          aria-hidden="true"
        />
      )
    case "fail":
      return (
        <XCircleIcon
          className="cp-check-icon size-3.5 shrink-0"
          data-tone="fail"
          aria-hidden="true"
        />
      )
    case "warn":
      return (
        <AlertTriangleIcon
          className="cp-check-icon size-3.5 shrink-0"
          data-tone="warn"
          aria-hidden="true"
        />
      )
    case "info":
      return (
        <ClockIcon
          className="cp-check-icon size-3.5 shrink-0"
          data-tone="info"
          aria-hidden="true"
        />
      )
    default:
      return (
        <CircleDashedIcon
          className="cp-check-icon size-3.5 shrink-0"
          data-tone="neutral"
          aria-hidden="true"
        />
      )
  }
}

export function ChecklistPrimitive({
  node,
  data,
}: {
  node: Extract<RenderNode, { as: "checklist" }>
  data: unknown
}): ReactElement | null {
  const raw = resolvePointer(data, node.from)
  if (!Array.isArray(raw) || raw.length === 0) return null
  const keyCounts = new Map<string, number>()
  return (
    <ul className="cp-checklist" data-primitive="checklist">
      {raw.map((entry) => {
        const label = formatRenderValue(readItemField(entry, node.item.label))
        const state = formatRenderValue(readItemField(entry, node.item.state), "state")
        const note = node.item.note ? formatRenderValue(readItemField(entry, node.item.note)) : ""
        const tone = stateTone(state)
        const reactKey = nextKey(keyCounts, `${label}:${state}:${note}`)
        return (
          <li key={reactKey} className="cp-check-row" data-tone={tone}>
            <ChecklistIcon tone={tone} />
            <div className="cp-check-copy">
              <span className="cp-check-label">{label}</span>
              {note ? <span className="cp-check-note">{note}</span> : null}
            </div>
            {state ? (
              <span className="cp-state-chip" data-tone={tone}>
                {state}
              </span>
            ) : null}
          </li>
        )
      })}
    </ul>
  )
}

export function MetricsStripPrimitive({
  node,
  data,
}: {
  node: Extract<RenderNode, { as: "metrics-strip" }>
  data: unknown
}): ReactElement | null {
  const root = resolvePointer(data, node.from)
  if (root === null || root === undefined || node.metrics.length === 0) return null
  const items = node.metrics
    .map((metric) => {
      const value = readItemField(root, metric.field)
      if (isBlank(value)) return null
      const formatted = formatRenderValue(value, metric.format)
      const tone = stateTone(fieldOrLiteral(root, metric.tone) ?? "neutral")
      return {
        key: `${metric.field}:${metric.label}`,
        label: metric.label,
        formatted,
        Icon: resolvePrimitiveIcon(metric.icon),
        tone,
      }
    })
    .filter((entry): entry is NonNullable<typeof entry> => entry !== null)
  if (items.length === 0) return null
  return (
    <ul className="cp-metrics" data-primitive="metrics-strip">
      {items.map(({ key, label, formatted, Icon, tone }) => (
        <li key={key} className="cp-metric" data-tone={tone}>
          <span className="cp-metric-label">
            {Icon ? <Icon className="size-3.5 shrink-0" aria-hidden="true" /> : null}
            {label}
          </span>
          <strong className="cp-metric-value">{formatted}</strong>
        </li>
      ))}
    </ul>
  )
}
