import { existsSync } from "node:fs"
import { release } from "node:os"
import type { Machine } from "../../cli/browser.ts"
import { type AgentId, detectAgent } from "../agents/detect.ts"
import type { Answers, Config } from "../config-values.ts"
import { editorBrowser, isSet, screenOf } from "../platform.ts"

/** Where a page such as an artifact is shown: the App, or as text in the terminal on a screenless machine. */
export function answersFor(config: Config, machine: Machine, asked?: Answers): Answers {
  if (asked !== undefined) return asked
  if (config.answers === "terminal") return "terminal"
  if (isSet(machine.env, "CI") || editorBrowser(machine.env, machine.exists) !== null) return "app"
  const screen = screenOf(machine)
  return screen === "ssh" || screen === "none" || screen === "container" ? "terminal" : "app"
}

export type Place = { answers: Answers; approvals: Answers; ask: boolean }

const thisMachine = (env: Machine["env"]): Machine => ({
  os: process.platform,
  release: release(),
  env,
  exists: existsSync,
  has: (command) => Bun.which(command) !== null,
})

/**
 * Where a new task asks its questions and its approvals, and whether to ask the person once: a flag
 * (`--terminal`, `--app`, or an App start) sets both; chosen rows set each side; CI keeps the App.
 * Started in a supported agent with nothing chosen, the task starts in that agent and its first
 * question is where to answer from now on. Started anywhere else (a script, another agent), it has
 * no picker to ask with, so the machine's screen decides as before.
 */
export function placeFor(
  config: Pick<Config, "answers" | "approvals" | "answerPlaceChosen">,
  env: Machine["env"],
  asked?: Answers,
  machine: Machine = thisMachine(env),
  agent: AgentId = detectAgent(env),
): Place {
  if (asked !== undefined) return { answers: asked, approvals: asked, ask: false }
  if (config.answerPlaceChosen)
    return { answers: config.answers, approvals: config.approvals ?? config.answers, ask: false }
  if (isSet(machine.env, "CI")) return { answers: "app", approvals: "app", ask: false }
  if (agent !== "unknown") return { answers: "terminal", approvals: "terminal", ask: true }
  const guessed = answersFor({ ...(config as Config), answers: "app" }, machine)
  return { answers: guessed, approvals: guessed, ask: false }
}
