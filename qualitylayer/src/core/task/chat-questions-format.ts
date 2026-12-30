import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { withoutRecommendationMarker } from "../../interaction/question-recommendations.ts"
import { detectAgent } from "../agents/detect.ts"
import { isNativeAgent, type NativeAgent } from "../agents/ids.ts"
import { homeVariable } from "../platform.ts"
import { AGENT_CAPABILITIES } from "../run/launch-spec.ts"
import { renderTerminal } from "../terminal/render.ts"
import type { ChatQuestions } from "./chat-questions.ts"
import { buildNativeEntry, packNativeCalls, type RenderedChoice } from "./chat-questions-native.ts"
import { choiceDescription } from "./choice-description.ts"
import { PICKER_TOOLS } from "./picker-tools.ts"
import type { Question } from "./question.ts"

export { PLAN_APPROVAL_QUESTION_ID } from "./chat-questions-native.ts"

async function codexDisabled(ctx: Ctx): Promise<boolean> {
  const home = homeVariable(ctx.env)
  const root = ctx.env.get("CODEX_HOME") || (home ? join(home, ".codex") : null)
  if (!root) return false
  try {
    const config = Bun.TOML.parse(await ctx.fs.readFile(join(root, "config.toml"))) as Record<
      string,
      unknown
    >
    const features = config.features as Record<string, unknown> | undefined
    return features?.default_mode_request_user_input === false
  } catch {
    return false
  }
}

async function resolvePickerAgent(
  ctx: Ctx,
  options: { agent?: string; nativeAvailable?: boolean },
): Promise<NativeAgent | "other"> {
  const detected = options.agent ?? detectAgent(ctx.env)
  if (!isNativeAgent(detected) || !AGENT_CAPABILITIES[detected].picker) return "other"
  if (options.nativeAvailable === false) return "other"
  if (detected === "codex" && (await codexDisabled(ctx))) return "other"
  return detected
}

function choiceCeiling(agent: NativeAgent | "other"): number {
  if (agent === "claude-code") return 4
  if (agent === "codex") return 3
  return Number.POSITIVE_INFINITY
}

function escapeChoicesFor(
  questions: readonly Question[],
  maximum: number,
  format: "current" | "v7",
): string[] {
  if (format === "v7") return ["Tell me more", "Not sure"]
  const largest = Math.max(0, ...questions.map((question) => question.choices.length))
  const allowUnsure =
    largest + 1 < maximum &&
    questions.every((question) => !question.gate && question.ownerRequest?.kind !== "budget")
  return [...(largest < maximum ? ["Tell me more"] : []), ...(allowUnsure ? ["Not sure"] : [])]
}

/** The labels QualityLayer hands this agent's dialog for one question, its escape choices included. */
export function offeredLabels(q: Question, agent: NativeAgent, format: "current" | "v7"): string[] {
  const limit = choiceCeiling(agent)
  const labels = q.choices.map((choice) => choice.label)
  return [...labels, ...escapeChoicesFor([q], limit, format)].slice(0, limit)
}

async function renderChoices(q: Question, format: "current" | "v7"): Promise<RenderedChoice[]> {
  const recommended =
    q.ownerRequest?.kind === "budget" ? [] : (q.recommendedChoices ?? [q.recommended])
  return Promise.all(
    q.choices.map(async (choice, index) => ({
      label: recommended.includes(index)
        ? `${withoutRecommendationMarker(choice.label)} (Recommended)`
        : choice.label,
      description: choiceDescription(q, choice, format),
      ...(choice.diagram
        ? {
            preview: await renderTerminal(`\`\`\`mermaid\n${choice.diagram}\n\`\`\``, {
              width: 80,
              lead: false,
            }),
          }
        : {}),
    })),
  )
}

function escapeHintFor(
  q: Question,
  offered: readonly RenderedChoice[],
  format: "current" | "v7",
): string {
  // A choice that says it needs no sentence beside it.
  const said = format === "v7" ? "Not sure" : "Tell me more"
  if (offered.some((choice) => choice.label === said)) return ""
  if (format === "v7") return "Type more or not sure in Other"
  return q.gate || q.ownerRequest?.kind === "budget"
    ? "You can also type your own answer, or: more"
    : "You can also type your own answer, or: more, not sure"
}

function formatNumberedEntry(q: Question, list: string, format: "current" | "v7"): string {
  const pickHint = q.multi
    ? "For multiple choices, type the numbers, for example 1, 3."
    : "Type the choice number or your own answer."
  const escapeLine =
    format !== "v7" && q.gate
      ? "Tell me more: type more."
      : "Tell me more: type more. Not sure: type not sure."
  return [`Question ${q.id}: ${q.question}`, q.why, q.found?.text, list, pickHint, escapeLine]
    .filter(Boolean)
    .join("\n\n")
}

async function formatOneQuestion(
  q: Question,
  agent: NativeAgent | "other",
  escapeChoices: readonly string[],
  format: "current" | "v7",
): Promise<{ native: Record<string, unknown>; numbered: string }> {
  const choices = await renderChoices(q, format)
  const limit = choiceCeiling(agent)
  const offered = [...choices]
  for (const label of escapeChoices) {
    if (offered.length < limit)
      offered.push({
        label,
        description:
          label === "Tell me more"
            ? "Explain the context before I choose."
            : "Use the recommendation and record my uncertainty.",
      })
  }
  const list = choices
    .map(
      (choice, index) =>
        `${index + 1}. ${[choice.label, choice.description].filter(Boolean).join(": ")}${choice.preview ? `\n${choice.preview}` : ""}`,
    )
    .join("\n")
  const multi =
    q.multi && (agent === "codex" || agent === "other")
      ? "For multiple choices, type the numbers, for example 1, 3."
      : ""
  // Claude Code's and Grok's options carry a description and preview; the others show the list.
  const rich = agent === "claude-code" || agent === "grok"
  const question = [
    q.question,
    q.why,
    q.found?.text,
    // Codex has no preview field; its text also exposes options beyond the native ceiling.
    !rich || choices.length > limit ? list : "",
    multi,
    escapeHintFor(q, offered, format),
  ]
    .filter(Boolean)
    .join("\n\n")
  const nativeOptions = offered.slice(0, limit).map(({ preview, ...choice }) =>
    // Grok shows a preview on a single-choice question only.
    preview && (agent === "claude-code" || (agent === "grok" && !q.multi))
      ? { ...choice, preview }
      : choice,
  )
  return {
    native: buildNativeEntry({ agent, q, question, nativeOptions }),
    numbered: formatNumberedEntry(q, list, format),
  }
}

export async function formattedQuestions(
  ctx: Ctx,
  questions: readonly Question[],
  options: { agent?: string; nativeAvailable?: boolean },
  format: "current" | "v7",
): Promise<ChatQuestions> {
  const agent = await resolvePickerAgent(ctx, options)
  const maximum = choiceCeiling(agent)
  const escapeChoices = escapeChoicesFor(questions, maximum, format)
  const entries = await Promise.all(
    questions.map((q) => formatOneQuestion(q, agent, escapeChoices, format)),
  )
  // One form per agent: its own picker's input, or the numbered text to print.
  if (agent === "other")
    return {
      agent,
      calls: questions.length ? [entries.map((entry) => entry.numbered).join("\n\n")] : [],
      ids: questions.length ? [questions.map((q) => q.id)] : [],
    }
  const { calls, ids } = packNativeCalls(
    agent,
    questions,
    entries.map((entry) => entry.native),
    maximum,
  )
  return {
    agent,
    ...(PICKER_TOOLS[agent] ? { tool: PICKER_TOOLS[agent] } : {}),
    calls,
    ids,
  }
}
