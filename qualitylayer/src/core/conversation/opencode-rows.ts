import { ownValue } from "../own-value.ts"
import { conversationAttachments, imageContentText, imageMessageText } from "./attachments.ts"
import type { OpencodeRow } from "./opencode.ts"
import {
  type OpencodeJson,
  opencodeErrorText,
  opencodeIso,
  opencodeObject,
  opencodeShell,
  opencodeText,
  opencodeTool,
} from "./opencode-tools.ts"
import { bounded, CONVERSATION_LIMITS, type ConversationEvent } from "./types.ts"

function seconds(created: unknown, completed: unknown): number | undefined {
  if (typeof created !== "number" || typeof completed !== "number" || completed < created)
    return undefined
  return Math.round((completed - created) / 100) / 10
}

function assistantPart(
  events: ConversationEvent[],
  context: { id: string; created: unknown; parent: string | undefined },
  part: OpencodeJson,
): void {
  const time = opencodeObject(part.time)
  if (part.type === "text") {
    const body = opencodeText(part.text).trim()
    if (body)
      events.push({
        id: context.id,
        at: opencodeIso(context.created),
        parent: context.parent,
        kind: "assistant",
        text: bounded(body, CONVERSATION_LIMITS.textChars),
      })
  } else if (part.type === "reasoning") {
    const body = opencodeText(part.text).trim()
    if (body)
      events.push({
        id: context.id,
        at: opencodeIso(time?.created),
        parent: context.parent,
        kind: "thinking",
        text: bounded(body, CONVERSATION_LIMITS.textChars),
        seconds: seconds(time?.created, time?.completed),
      })
  } else if (part.type === "tool") {
    opencodeTool(events, context.id, part, context.parent)
  } else if (typeof part.type === "string") {
    events.push({
      id: context.id,
      parent: context.parent,
      kind: "unknown",
      label: `assistant ${part.type}`,
    })
  }
}

function assistantRow(
  events: ConversationEvent[],
  row: OpencodeRow,
  data: OpencodeJson,
  parent: string | undefined,
): void {
  const content = Array.isArray(data.content) ? data.content : []
  const created = opencodeObject(data.time)?.created
  content.forEach((raw, index) => {
    const part = opencodeObject(raw)
    if (part) assistantPart(events, { id: `${row.id}:${index}`, created, parent }, part)
  })
  const error = opencodeObject(data.error)
  if (error) {
    events.push({
      id: `${row.id}:error`,
      at: opencodeIso(opencodeObject(data.time)?.completed) ?? opencodeIso(created),
      parent,
      kind: "error",
      text: bounded(opencodeErrorText(error, "The request failed"), 2000),
    })
  }
}

function userRow(
  events: ConversationEvent[],
  row: OpencodeRow,
  data: OpencodeJson,
  parent: string | undefined,
): void {
  const attachments = conversationAttachments(data).map((image) =>
    image.source?.kind === "inline"
      ? {
          ...image,
          source: {
            kind: "database" as const,
            digest: image.source.digest,
            session: row.session,
            seq: row.seq,
            pointer: image.source.pointer ?? [],
          },
        }
      : image,
  )
  const body = imageMessageText(
    opencodeText(data.text) || imageContentText(data.content),
    attachments,
  )
  if ((body || attachments.length) && !parent) {
    events.push({
      id: row.id,
      at: opencodeIso(opencodeObject(data.time)?.created),
      kind: "user",
      text: bounded(body, CONVERSATION_LIMITS.textChars),
      ...(attachments.length ? { attachments } : {}),
    })
  }
}

function skillRow(
  events: ConversationEvent[],
  row: OpencodeRow,
  data: OpencodeJson,
  parent: string | undefined,
): void {
  const at = opencodeIso(opencodeObject(data.time)?.created)
  events.push({
    id: row.id,
    at,
    parent,
    kind: "tool",
    callId: row.id,
    name: "skill",
    tool: "other",
    target: opencodeText(data.name) || undefined,
  })
  events.push({
    id: `${row.id}:result`,
    at,
    parent,
    kind: "tool-result",
    callId: row.id,
    ok: true,
    summary: "loaded",
  })
}

function compactionRow(
  events: ConversationEvent[],
  row: OpencodeRow,
  data: OpencodeJson,
  parent: string | undefined,
): void {
  const at = opencodeIso(opencodeObject(data.time)?.created)
  if (opencodeText(data.status) === "failed") {
    events.push({
      id: `${row.id}:error`,
      at,
      parent,
      kind: "error",
      text: bounded(opencodeErrorText(opencodeObject(data.error), "Compaction failed"), 2000),
    })
  } else {
    events.push({ id: row.id, at, parent, kind: "compaction" })
  }
}

type RowHandler = (
  events: ConversationEvent[],
  row: OpencodeRow,
  data: OpencodeJson,
  parent: string | undefined,
) => void

const IGNORED_TYPES = new Set([
  "agent-switched",
  "model-switched",
  "location-switched",
  "synthetic",
  "system",
])

const ROW_HANDLERS: Record<string, RowHandler> = {
  user: userRow,
  assistant: assistantRow,
  shell: (events, row, data) => opencodeShell(events, row.id, data),
  skill: skillRow,
  compaction: compactionRow,
  idle: (events, row, data, parent) => {
    if (data.outcome === "failed") {
      events.push({
        id: row.id,
        at: opencodeIso(opencodeObject(data.time)?.created),
        parent,
        kind: "error",
        text: bounded(opencodeErrorText(opencodeObject(data.error), "The run failed"), 2000),
      })
    }
  },
}

/**
 * Events for already fetched rows, in the order given. A subagent's session is another `session` value;
 * `parents` points it at the tool call that started it, and its first user message (the task) is not drawn.
 */
export function mapOpencodeRows(
  rows: OpencodeRow[],
  options: { parents?: Record<string, string> } = {},
): ConversationEvent[] {
  const events: ConversationEvent[] = []
  for (const row of rows) {
    let data: OpencodeJson | undefined
    try {
      data = opencodeObject(JSON.parse(row.data))
    } catch {
      data = undefined
    }
    if (!data || IGNORED_TYPES.has(row.type)) continue
    const parent = options.parents?.[row.session]
    const handler = ownValue(ROW_HANDLERS, row.type)
    if (handler) handler(events, row, data, parent)
    else
      events.push({
        id: row.id,
        at: opencodeIso(opencodeObject(data.time)?.created),
        parent,
        kind: "unknown",
        label: `message ${row.type}`,
      })
  }
  return events
}
