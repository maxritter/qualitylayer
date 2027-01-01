// What a person reads when they type `doctor`, `licence status`, `agents list` or `board list`. The
// same records in full are one `--json` away.

import { AGENT_SETUP, type AgentHealth } from "../core/agents/health-types.ts"
import { AGENT_NAMES, type NativeAgent } from "../core/agents/ids.ts"
import type { NextIdea } from "../core/board/next.ts"
import type { BoardCard, BoardState } from "../core/board/types.ts"
import type { IntegrationHealth } from "../core/install/integration.ts"
import type { QuestionPicker } from "../core/install/question-pickers.ts"
import type { LicenceStatus } from "../core/licensing-client/contract.ts"
import type { DoctorReport } from "../core/task/doctor.ts"
import { cardStatus } from "../ui/board/presentation.ts"
import { daysWords, renewsWords } from "../ui/licence-words.ts"

const fullData = (command: string) => `For the full data: qualitylayer ${command} --json`

/** Rows as aligned columns, two spaces in; an empty last cell leaves no trailing space. */
export function columns(rows: readonly (readonly string[])[]): string[] {
  const widths = (rows[0] ?? []).map((_, at) =>
    Math.max(...rows.map((row) => row[at]?.length ?? 0)),
  )
  return rows.map((row) =>
    `  ${row.map((cell, at) => cell.padEnd(widths[at] ?? 0)).join("   ")}`.trimEnd(),
  )
}

/** Blocks of lines with one empty line between them; an empty block is left out. */
const page = (...blocks: readonly (readonly string[])[]): string =>
  blocks
    .filter((block) => block.length > 0)
    .map((block) => block.join("\n"))
    .join("\n\n")

const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

function pickerWords({ state, reason }: QuestionPicker): string {
  if (state === "off") return `off (${reason})`
  return state === "ready" ? "ready" : "numbered choices"
}

export function doctorLines(found: {
  consistent: boolean
  /** The open tasks the person has not archived. */
  open: number
  reports: readonly DoctorReport[]
  holders: readonly { message: string }[]
  launcher: string | null
  pickers: readonly QuestionPicker[]
}): string {
  const { consistent, open, reports, holders, launcher, pickers } = found
  const told = [
    ...reports.filter((report) => !report.consistent || report.repaired),
    ...holders,
  ].map(({ message }) => message)
  return page(
    [
      consistent ? "Everything is consistent." : "Something needs attention.",
      `${open === 0 ? "No open task" : count(open, "open task")} in this repository.`,
    ],
    [...told, ...(launcher === null ? [] : [launcher])],
    pickers.length === 0
      ? []
      : [
          "Question picker",
          ...columns(pickers.map((picker) => [AGENT_NAMES[picker.agent], pickerWords(picker)])),
        ],
    [fullData("doctor")],
  )
}

export function licenceLines(info: LicenceStatus & { message: string }): string {
  const paid = info.state === "active" && info.tier !== "trial"
  const trial = info.state === "active" && !paid
  const renews = paid ? renewsWords(info.renews) : null
  return page(
    [
      trial ? `Trial: ${daysWords(info.daysLeft ?? 0)}. Licences: ${info.buy}` : info.message,
      ...(renews === null ? [] : [`It ${renews}.`]),
      ...(paid ? [`Billing account: ${info.portal}`] : []),
    ],
    [fullData("licence status")],
  )
}

type AgentRow = AgentHealth & { integration?: IntegrationHealth }

/** What an agent prints beside its version is in the full data. */
const firstLine = (text: string) => text.trim().split("\n", 1)[0] ?? ""

function programWords({ status, version, detail }: AgentRow): string {
  if (status === "available") return firstLine(version ?? "installed")
  if (status === "failed")
    return `needs attention${detail === null ? "" : ` (${firstLine(detail)})`}`
  return status === "not-found" ? "not installed" : "not checked"
}

const INTEGRATION_WORDS: Record<IntegrationHealth["status"], string> = {
  ready: "set up",
  repair: "needs repair",
  absent: "not set up",
}

export function agentsLines(agents: readonly AgentRow[], repaired: NativeAgent | null): string {
  const broken = agents.find(({ integration }) => integration?.status === "repair")
  const missing = agents.length === 1 && agents[0]?.status === "not-found" ? agents[0] : undefined
  return page(
    repaired === null ? [] : [`Repaired ${AGENT_NAMES[repaired]}.`],
    [
      ...columns([
        ["Agent", "Program", "QualityLayer", "Sign-in"],
        ...agents.map((row) => [
          AGENT_NAMES[row.agent],
          programWords(row),
          INTEGRATION_WORDS[row.integration?.status ?? "absent"],
          row.account ?? "",
        ]),
      ]),
    ],
    [
      ...(agents.some(({ status }) => status === "not-checked")
        ? ["Check them now: qualitylayer agents check"]
        : []),
      ...(broken
        ? [`Put QualityLayer's files back: qualitylayer agents repair ${broken.agent}`]
        : []),
      ...(missing ? [`Install it: ${AGENT_SETUP[missing.agent]}`] : []),
      fullData("agents list"),
    ],
  )
}

/** Which card each idea waits for, as the whole Board says it. */
type Waits = ReadonlyMap<string, string>

function cardRows(cards: readonly BoardCard[], waits: Waits | undefined) {
  const labelled = cards.some(({ label }) => label)
  return columns(
    cards.map((card) => {
      const parent = waits?.get(card.id)
      const status = `${cardStatus(card) || "Idea"}${parent ? `, waits for ${parent}` : ""}`
      return [card.id, status, ...(labelled ? [card.label ?? ""] : []), card.title]
    }),
  )
}

/** The cards of one project's board; `command` is the read that was asked for. */
export function boardLines(board: BoardState, waits: Waits, command: string): string {
  return page(
    board.paused ? ["Planning is paused."] : [],
    board.cards.length > 0 ? cardRows(board.cards, waits) : ["No cards."],
    [fullData(command)],
  )
}

/** The same across projects, each under its name. */
export function boardsLines(
  boards: readonly { project: string; name: string; cards: BoardState["cards"] }[],
  waits: ReadonlyMap<string, Waits>,
  { unavailable, command }: { unavailable: readonly string[]; command: string },
): string {
  const filled = boards.filter(({ cards }) => cards.length > 0)
  return page(
    ...(filled.length > 0
      ? filled.map(({ project, name, cards }) => [name, ...cardRows(cards, waits.get(project))])
      : [["No cards."]]),
    [
      ...(unavailable.length > 0 ? [`Could not be read: ${unavailable.join(", ")}`] : []),
      fullData(command),
    ],
  )
}

/** What `board create` added, and what stands there already in nearly the same words. */
export const createdLines = (created: readonly BoardCard[], similar: readonly string[]): string =>
  page(
    created.map(
      ({ id, title, dependsOn }) =>
        `Added ${id} · ${title}${dependsOn?.length ? `, waits for ${dependsOn.join(", ")}` : ""}`,
    ),
    similar,
  )

type NextReply =
  | (Extract<NextIdea, { card: BoardCard }> & { moves: { what: string; move: string }[] })
  | (Extract<NextIdea, { waiting: unknown }> & { message: string })

/** `board next`: the idea with what it holds, or why none is ready. */
export function nextLines(reply: NextReply): string {
  if ("waiting" in reply)
    return page([
      reply.message,
      ...columns(
        reply.waiting.map(({ id, title, waits_for }) => [id, title, `waits for ${waits_for}`]),
      ),
    ])
  const { card, context, moves } = reply
  return page(
    [`${card.id} · ${card.title}`, ...(card.label ? [`Label: ${card.label}`] : [])],
    context ? [context] : [],
    moves.map(({ what, move }) => `To ${what}: ${move}`),
  )
}
