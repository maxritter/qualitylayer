import type { Ctx } from "../../ctx.ts"
import { sessionAnswers } from "./session-proof-answers.ts"
import { codexAnswers } from "./session-proof-codex-answers.ts"
import { pickerCallsIn } from "./session-proof-hooked-calls.ts"
import {
  claudeCommandWords,
  extractCodexMessage,
  nativeMessage,
} from "./session-proof-native-messages.ts"
import { readSessionRecords } from "./session-proof-records.ts"
import {
  asObject,
  contentText,
  parseStamp,
  type Row,
  type SessionRequest,
  type UserMessageProof,
} from "./session-proof-types.ts"

function isSkippableClaudeOrPiRow(
  request: SessionRequest,
  row: Row,
  m: Record<string, unknown> | null,
): boolean {
  if (
    m?.role !== "user" ||
    row.isMeta === true ||
    row.isSidechain === true ||
    row.isCompactSummary === true
  )
    return true
  if (row.type !== (request.agent === "claude-code" ? "user" : "message")) return true
  const origin = asObject(row.origin)?.kind
  if (origin !== undefined && origin !== "human") return true
  return (
    Array.isArray(m.content) && m.content.some((part) => asObject(part)?.type === "tool_result")
  )
}

function extractClaudeOrPiMessage(
  request: SessionRequest,
  row: Row,
): { words: unknown; typedAt?: unknown } | null {
  const queued = asObject(row.attachment)
  if (
    request.agent === "claude-code" &&
    row.type === "attachment" &&
    queued?.type === "queued_command"
  ) {
    const isHuman =
      asObject(queued.origin)?.kind === "human" && queued.commandMode !== "task-notification"
    return isHuman ? { words: queued.prompt, typedAt: queued.timestamp ?? row.timestamp } : null
  }
  const m = asObject(row.message)
  if (!m || isSkippableClaudeOrPiRow(request, row, m)) return null
  if (typeof m.content === "string") return { words: m.content }
  const hasText =
    Array.isArray(m.content) && m.content.some((part) => asObject(part)?.type === "text")
  return { words: hasText ? contentText(m.content) : undefined }
}

function extractHookedHumanMessage(
  request: SessionRequest,
  row: Row,
): { words: unknown; typedAt?: unknown } | null {
  if (request.agent === "opencode")
    return row.type === "user" ? { words: asObject(row.payload)?.text } : null
  if (request.agent === "codex") return extractCodexMessage(request, row)
  if (["claude-code", "pi", "oh-my-pi"].includes(request.agent))
    return extractClaudeOrPiMessage(request, row)
  return null
}

function rowToUserMessage(request: SessionRequest, row: Row): UserMessageProof | null | undefined {
  const native = nativeMessage(request, row)
  if (native !== undefined) return native
  const extracted = extractHookedHumanMessage(request, row)
  if (!extracted) return undefined
  let { words } = extracted
  if (request.agent === "claude-code" && typeof words === "string") {
    if (/^\[Request interrupted by user(?: for tool use)?\]$/.test(words.trim())) return undefined
    words = claudeCommandWords(words)
  }
  const at = parseStamp(
    request.agent === "opencode" ? row.time_created : (extracted.typedAt ?? row.timestamp),
  )
  return typeof words === "string" && words.trim() && at !== null
    ? { ...request, prompt: words, recordedAt: at }
    : null
}

const messagesIn = (rows: Row[], request: SessionRequest) =>
  rows.flatMap((row) => {
    const message = rowToUserMessage(request, row)
    return message === undefined ? [] : [message]
  })

/** What the person typed into the agent's own question dialog, never a choice they clicked there. */
const dialogWords = (rows: Row[], request: SessionRequest): UserMessageProof[] =>
  pickerCallsIn(rows, request.agent).flatMap(({ id, input, questions, result, ...call }) =>
    call.by === "person" && call.recordedAt !== null
      ? sessionAnswers(questions ?? input, result).flatMap(({ question, typed }) =>
          typed === undefined
            ? []
            : [
                {
                  ...request,
                  prompt: typed,
                  recordedAt: call.recordedAt as number,
                  dialog: { callId: id, question },
                },
              ],
        )
      : [],
  )

/**
 * Everything the person typed in the session, oldest first: their messages, and their own words in the
 * agent's question dialog. A message whose words are cut off or have no time is null. A long record is
 * read from its end; with `since` the messages as far back as then.
 */
export async function userMessages(
  ctx: Ctx,
  request: SessionRequest,
  since?: number,
): Promise<(UserMessageProof | null)[] | null> {
  try {
    const rows = await readSessionRecords(ctx, request, since)
    if (!rows) return null
    const found: (UserMessageProof | null)[] = messagesIn(rows, request)
    const typed = request.agent === "codex" ? codexAnswers(rows, request) : []
    for (const words of [...dialogWords(rows, request), ...typed]) {
      const next = found.findIndex((m) => m !== null && m.recordedAt > words.recordedAt)
      found.splice(next < 0 ? found.length : next, 0, words)
    }
    return found
  } catch {
    return null
  }
}

/** The last message of the chat itself; null when its words are cut off or have no time. */
export async function latestUserMessage(
  ctx: Ctx,
  request: SessionRequest,
): Promise<UserMessageProof | null> {
  const rows = await readSessionRecords(ctx, request).catch(() => null)
  return rows === null ? null : (messagesIn(rows, request).at(-1) ?? null)
}
