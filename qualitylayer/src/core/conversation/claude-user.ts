import { conversationAttachments, imageContentText, imageMessageText } from "./attachments.ts"
import type { ClaudeState } from "./claude.ts"
import {
  type ClaudeJson,
  claudeClean,
  claudeIdOf,
  claudeObj,
  claudeParentOf,
  claudePromptText,
  claudeResultText,
  claudeStr,
  completedClaudeTask,
  nativeTaskOrigin,
} from "./claude-helpers.ts"
import { claudeToolResult } from "./claude-tools.ts"
import { bounded, CONVERSATION_LIMITS, type ConversationEvent } from "./types.ts"

export function humanQueuedCommand(
  rec: ClaudeJson,
  attachment: ClaudeJson | undefined,
  state: ClaudeState,
  out: ConversationEvent[],
): void {
  if (
    attachment?.type !== "queued_command" ||
    attachment.commandMode === "task-notification" ||
    claudeObj(attachment.origin)?.kind !== "human"
  )
    return
  const attachments = conversationAttachments(attachment.prompt)
  const text = imageMessageText(
    claudePromptText(imageContentText(attachment.prompt)) ?? "",
    attachments,
  )
  const id = claudeStr(attachment.source_uuid) ?? claudeIdOf(rec, state)
  if ((!text && !attachments.length) || state.prompts[id]) return
  state.prompts[id] = true
  out.push(
    claudeClean({
      id,
      at: claudeStr(attachment.timestamp) ?? claudeStr(rec.timestamp),
      kind: "user" as const,
      text: bounded(text, CONVERSATION_LIMITS.textChars),
      ...(attachments.length ? { attachments } : {}),
    }),
  )
}

function extractUserRawText(content: unknown): string {
  if (typeof content === "string") return content
  if (!Array.isArray(content)) return ""
  return content
    .map((part) => {
      const block = claudeObj(part)
      return block?.type === "text" ? (claudeStr(block.text) ?? "") : ""
    })
    .filter((text) => text !== "")
    .join("\n")
}

const LOCAL_COMMAND = /<command-name>|^\s*<bash-input>/
/** What Claude Code records after a command it ran by itself. */
const LOCAL_OUTPUT = /^\s*<(?:local-command-std(?:out|err)|bash-std(?:out|err))>/

function isHumanUserRecord(rec: ClaudeJson): boolean {
  if (rec.isMeta === true || rec.isSidechain === true) return false
  const origin = claudeStr(claudeObj(rec.origin)?.kind)
  return origin === undefined || origin === "human"
}

/** What the person wrote, and once its output is there, that Claude Code ran it by itself. */
function personLine(
  content: unknown,
  line: { id: string; at: string | undefined },
  state: ClaudeState,
  out: ConversationEvent[],
): void {
  const attachments = conversationAttachments(content)
  const raw = extractUserRawText(content)
  if (state.command && LOCAL_OUTPUT.test(raw)) out.push({ ...state.command, local: true })
  const text = imageMessageText(claudePromptText(raw) ?? "", attachments)
  if (!text && !attachments.length) return
  state.prompts[line.id] = true
  const said = claudeClean({
    ...line,
    kind: "user" as const,
    text: bounded(text, CONVERSATION_LIMITS.textChars),
    ...(attachments.length ? { attachments } : {}),
  })
  state.command = LOCAL_COMMAND.test(raw) ? said : undefined
  out.push(said)
}

export function claudeUser(rec: ClaudeJson, state: ClaudeState, out: ConversationEvent[]): void {
  const message = claudeObj(rec.message)
  if (!message) return
  const uuid = claudeIdOf(rec, state)
  const at = claudeStr(rec.timestamp)
  const parent = claudeParentOf(rec, state)
  const content = message.content
  const noticeOrigin = claudeObj(rec.origin)
  const nativeNotice =
    nativeTaskOrigin(noticeOrigin) ||
    (rec.isMeta === true && noticeOrigin === undefined && rec.isSidechain !== true)
  if (nativeNotice) completedClaudeTask(claudeResultText(content), state)
  if (Array.isArray(content) && content.some((block) => claudeObj(block)?.type === "tool_result")) {
    content.forEach((raw, index) => {
      const block = claudeObj(raw)
      if (block?.type === "tool_result")
        claudeToolResult(block, rec, { id: `${uuid}:r${index}`, at, parent, state, out })
    })
    return
  }
  if (rec.isCompactSummary === true) {
    if (state.lastBoundary === undefined || claudeStr(rec.parentUuid) !== state.lastBoundary)
      out.push(claudeClean({ id: uuid, at, parent, kind: "compaction" as const }))
    return
  }
  if (isHumanUserRecord(rec)) personLine(content, { id: uuid, at }, state, out)
}
