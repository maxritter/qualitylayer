import {
  asObject,
  completedCall,
  type NativeCall,
  parseStamp,
  type Row,
} from "./session-proof-types.ts"

/** A native server restart ends outstanding tools. A user message by itself can arrive while a tool is still running. */
function antigravityRestart(row: Row, previous: Row | undefined): boolean {
  const isSystem = row.type === "SYSTEM_MESSAGE" && row.source === "SYSTEM" && row.status === "DONE"
  const afterUser =
    previous?.type === "USER_INPUT" &&
    previous.source === "USER_EXPLICIT" &&
    typeof previous.step_index === "number" &&
    row.step_index === previous.step_index + 1
  if (
    !isSystem ||
    !afterUser ||
    typeof row.content !== "string" ||
    parseStamp(row.created_at) === null
  )
    return false
  const message = `The following is a <SYSTEM_MESSAGE> not actually sent by the user. It is provided by the system as important information to pay attention to.\n\n<SYSTEM_MESSAGE>\n[Message] timestamp=${row.created_at} sender=system priority=MESSAGE_PRIORITY_LOW content=[Notice] All your subagents and background tasks have been stopped due to server restart.`
  return row.content.startsWith(message) && row.content.trimEnd().endsWith("</SYSTEM_MESSAGE>")
}

function parseQuestionsArg(raw: unknown): unknown[] | null {
  if (Array.isArray(raw)) return raw
  if (typeof raw !== "string") return null
  try {
    const parsed = JSON.parse(raw) as unknown
    return Array.isArray(parsed) ? parsed : null
  } catch {
    return null
  }
}

/** A call whose result is still to come, and the only row that can hold it. */
type Waiting = { call: NativeCall; at: number | null } | null

const isPicker = (value: unknown): boolean => asObject(value)?.name === "ask_question"

/**
 * Rows carry no call IDs. A picker alone in its step owns the next result. Beside other tools it owns
 * the one row at its own place: a step's results are numbered in the order of its calls, whichever
 * finishes first, so what another tool printed never stands there. Two pickers in one step, or a step
 * that starts while an earlier result is outstanding, prove nothing.
 */
function collectPlannerTools(row: Row, calls: NativeCall[], waiting: Waiting[]): void {
  const tools = Array.isArray(row.tool_calls) ? row.tool_calls : []
  const provable = waiting.length === 0 && tools.filter(isPicker).length === 1
  if (waiting.length > 0) waiting.fill(null)
  tools.forEach((value, index) => {
    const tool = asObject(value)
    const asked = parseQuestionsArg(asObject(tool?.args)?.questions)
    if (tool === null || !isPicker(tool) || asked === null) {
      waiting.push(null)
      return
    }
    const questions = asked.map((q) => {
      const options = asObject(q)?.options
      return {
        question: asObject(q)?.question,
        options: (Array.isArray(options) ? options : []).map((label) => ({ label })),
        multiSelect: asObject(q)?.is_multi_select === true,
      }
    })
    const call: NativeCall = {
      id: `${row.step_index}:${index}`,
      input: tool.args,
      questions: { questions },
      recordedAt: parseStamp(row.created_at),
    }
    calls.push(call)
    const own = typeof row.step_index === "number" ? row.step_index + 1 + index : Number.NaN
    waiting.push(provable ? { call, at: tools.length === 1 ? null : own } : null)
  })
}

function applyGenericAnswer(row: Row, waiting: Waiting | undefined): void {
  if (!waiting || (waiting.at !== null && waiting.at !== row.step_index)) return
  const { call } = waiting
  const content = typeof row.content === "string" ? row.content : ""
  // The full transcript can repeat the two timestamps and include a Duration line before A1:.
  const validFormat =
    /^(Created At: .+\nCompleted At: .+)\n(?:\1\n)?(?:Duration: .+\n)?A\d+: .*(?:\nA\d+: .*)*$/.test(
      content.trim(),
    )
  if (!validFormat) return
  const shown = parseStamp(/^Created At: (.+)$/m.exec(content)?.[1])
  const done = parseStamp(/^Completed At: (.+)$/m.exec(content)?.[1])
  const questions = (call.questions as { questions: { question: unknown }[] }).questions
  const answers: Record<string, string> = {}
  if (shown !== null && done !== null && done > shown) {
    for (const [, n, text] of content.matchAll(/^A(\d+): (.*)$/gm)) {
      const question = questions[Number(n) - 1]?.question
      if (typeof question === "string" && text && text !== "User Skipped") answers[question] = text
    }
  }
  const found = completedCall(
    { ...call, recordedAt: shown, by: "person" as const },
    { answers },
    done,
  )
  if (found) Object.assign(call, found)
}

/**
 * Antigravity's `ask_question` calls: a planner step's `tool_calls`, answered by a GENERIC
 * row (`Created At`, `Completed At`, one `A<n>: <answer>` line per question).
 */
export function antigravityCalls(rows: Row[]): NativeCall[] {
  if (rows.some((row) => row.type === "qualitylayer_omitted_prefix")) return []
  const calls: NativeCall[] = []
  const waiting: Waiting[] = []
  for (const [index, row] of rows.entries()) {
    if (waiting.length && antigravityRestart(row, rows[index - 1])) {
      waiting.length = 0
      continue
    }
    if (row.type === "PLANNER_RESPONSE") collectPlannerTools(row, calls, waiting)
    else if (row.type === "GENERIC") applyGenericAnswer(row, waiting.shift())
  }
  return calls
}
