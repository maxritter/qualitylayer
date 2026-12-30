import type { NativeAgent } from "../agents/ids.ts"
import { folderDoc } from "../docs/names.ts"
import type { Question } from "./question.ts"

export type RenderedChoice = { label: string; description: string; preview?: string }

export const PLAN_APPROVAL_QUESTION_ID = "review-approve-plan"

/** The picker's tab: clients cut it after twelve characters. */
const headerOf = ({ gate, number }: Question): string =>
  gate === undefined ? `Question ${number}` : gate === folderDoc("plan") ? "Plan" : "Review"

export function buildNativeEntry(params: {
  agent: NativeAgent | "other"
  q: Question
  question: string
  nativeOptions: RenderedChoice[]
}): Record<string, unknown> {
  const { agent, q, question, nativeOptions } = params
  const labels = nativeOptions.map((choice) => choice.label)
  const several = q.multi === true
  if (agent === "antigravity") return { question, options: labels, is_multi_select: several }
  if (agent === "grok") return { question, options: nativeOptions, multi_select: several }
  if (agent === "copilot") {
    const schema = several ? { items: { type: "string", enum: labels } } : { enum: labels }
    return { type: several ? "array" : "string", title: q.question, ...schema, text: question }
  }
  return {
    ...(agent === "codex" || agent === "pi" || agent === "oh-my-pi" ? { id: q.id } : {}),
    header: headerOf(q),
    question,
    options: nativeOptions,
    ...(agent === "claude-code" ? { multiSelect: several } : {}),
    ...(agent === "opencode" ? { multiple: several } : {}),
    ...(agent === "pi" || agent === "oh-my-pi" ? { multi: several } : {}),
  }
}

export function packNativeCalls(
  agent: NativeAgent,
  questions: readonly Question[],
  native: Record<string, unknown>[],
  maximum: number,
): { calls: unknown[]; ids: string[][] } {
  if (agent === "copilot" && questions.length > 0) {
    // Copilot asks one form: the message shows every question, each field takes one answer.
    return {
      calls: [
        {
          message: native.map((field) => field.text).join("\n\n"),
          requestedSchema: {
            type: "object",
            properties: Object.fromEntries(
              native.map(({ text: _text, ...field }, n) => [questions[n]?.id, field]),
            ),
            required: questions.map((q) => q.id),
          },
        },
      ],
      ids: [questions.map((q) => q.id)],
    }
  }
  const calls: unknown[] = []
  const ids: string[][] = []
  for (let offset = 0; offset < native.length; offset += maximum) {
    calls.push({ questions: native.slice(offset, offset + maximum) })
    ids.push(questions.slice(offset, offset + maximum).map((q) => q.id))
  }
  return { calls, ids }
}
