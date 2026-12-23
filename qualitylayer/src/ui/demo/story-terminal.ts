// A task's session as its terminal shows it: the same record its Conversation draws, so both views of one session
// say the same at every step of the story.

import type { RunWindow } from "../run-context.tsx"
import { runTaskId } from "../runs-api.ts"
import type { TerminalMeta } from "./claude-terminal.ts"
import { type Scene, sceneAt } from "./gallery-conversation.ts"
import { placeOf, type Story, storyOfTask } from "./story-place.ts"
import { isLight, MOMENTS, type Moment, type Where } from "./task/moments.ts"
import type { VerifyMode } from "./verify-mode.ts"

/** Lines stay this short, so a terminal docked on the right shows them unwrapped. */
const WIDTH = 42

function wrapped(text: string): string[] {
  const lines = [""]
  for (const word of text.split(" ")) {
    const last = lines.at(-1) ?? ""
    if (last !== "" && last.length + word.length >= WIDTH) lines.push(word)
    else lines[lines.length - 1] = last === "" ? word : `${last} ${word}`
  }
  return lines
}

/** One entry of the transcript: its mark, then its lines under each other. */
const entry = (mark: string, text: string): string[] =>
  wrapped(text).map((line, at) => (at === 0 ? `${mark} ${line}` : `  ${line}`))

function transcript({ request, reads, command, result, answer, working, running }: Scene): string {
  return [
    ...entry("❯", request),
    "",
    ...reads.map((path) => `● Read(${path.split("/").slice(-2).join("/")})`),
    ...entry("●", `Bash(${command})`),
    ...wrapped(result).map((line, at) => (at === 0 ? `  ⎿ ${line}` : `    ${line}`)),
    "",
    ...answer.split("\n\n").flatMap((part) => [...entry("●", part.replaceAll("`", "")), ""]),
    ...(running ? [`● Update(${running.edit.split("/").at(-1)})`, ""] : []),
    ...(working ? ["✻ Working…", ""] : []),
  ].join("\n")
}

const STEP = { plan: "Plan", implement: "Implement", verify: "Verify", shipped: "Shipped" } as const
type StepAt = keyof typeof STEP

const IN_VERIFY: Record<VerifyMode, string> = {
  checking: "checking the change",
  fixing: "checking the fix",
  asked: "waits for your answer",
  yours: "waits for your review",
  rechecking: "checking again",
}

/** A few words: the band has room for no more. */
const statusOf = (moment: Where | undefined): string =>
  moment?.mode ? IN_VERIFY[moment.mode] : (moment?.words.split(" · ")[0] ?? "approved")

function billingMeta(at: string): TerminalMeta {
  const moment = Object.hasOwn(MOMENTS, at) ? MOMENTS[at as Moment] : undefined
  const light = at.startsWith("dates-") || at.startsWith("pull-413") || isLight(at as Moment)
  return {
    repo: "platform",
    step: STEP[(moment?.stage ?? "shipped") as StepAt],
    task: light ? "· Invoice dates" : "· Usage-based billing",
    status: statusOf(moment),
    branch: light ? "fix/invoice-dates" : "feat/usage-billing",
  }
}

const BUG_AT: Record<string, [step: string, status: string]> = {
  bug: ["Reproduce", "waits for you"],
  "bug-cause": ["Root cause", "waits for your approval"],
  "bug-fix": ["Fix", "building the fix"],
  "bug-verify": ["Verify & PR", "waits for your review"],
}

const META: Record<Story, (at: string) => TerminalMeta> = {
  billing: billingMeta,
  bug: (at) => {
    const [step, status] = BUG_AT[at] ?? ["Shipped", "approved"]
    return { repo: "web", step, task: "· Exports time out", status, branch: "fix/export-timeout" }
  },
  review: (at) => ({
    repo: "platform",
    step: "Review",
    task: "· Usage export as CSV",
    status: at === "review" ? "ready for you" : "reading the change",
    branch: "feat/usage-export",
  }),
}

/** The terminal of a window whose task tells a story; undefined for any other window. */
export function storyTerminal(run: RunWindow): { text: string; meta: TerminalMeta } | undefined {
  const task = runTaskId(run)
  const place = placeOf(task)
  const story = task === undefined ? undefined : storyOfTask(task)
  const scene = place && sceneAt(place.at, place.said)
  if (place === undefined || story === undefined || scene === undefined) return undefined
  return { text: transcript(scene), meta: META[story](place.at) }
}
