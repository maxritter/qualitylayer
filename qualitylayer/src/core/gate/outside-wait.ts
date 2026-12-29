// Where a session waits: the App wakes the sessions it runs; a session outside it (the person's own
// terminal, IDE or agent app) has nothing that wakes it once its turn ends, so it waits with
// `gate wait`, which returns as soon as the person or the reviewers are done.

import type { Ctx } from "../../ctx.ts"
import { detectAgent } from "../agents/detect.ts"
import { commandEndWakes } from "../agents/wakes.ts"
import { inManagedTaskTerminal, managed } from "../run/bind.ts"
import { approvesInAgent } from "../task/sides.ts"
import type { Task } from "../task/store.ts"

/** The command a session outside the App waits with. */
export const GATE_WAIT = "qualitylayer gate wait"
/** The command it waits with for the answer to a question in the App. */
export const ANSWER_WAIT = "qualitylayer question poll --wait --json"

/**
 * Whether this session runs outside the App: no App run started it for this task. An agent the person
 * starts in one of the App's terminals inherits that run's name, but the App cannot wake it.
 */
export function outsideApp(ctx: Ctx, task: Pick<Task, "repoId" | "slug" | "repoRoot">): boolean {
  if (managed(ctx)?.agent === "other") return true
  return !ctx.env.get("QUALITYLAYER_RUN") && !inManagedTaskTerminal(ctx, task)
}

/**
 * How the agent waits outside the App with `command`, as the end of a sentence. Where a background
 * command that ends starts the agent's next turn, one wait lasts as long as the person takes; any
 * other agent has to stay in its turn, and says once how the person can bring it back.
 */
export function waitWords(ctx: Ctx, command: string, until: string): string {
  const agent = detectAgent(ctx.env)
  if (commandEndWakes(agent))
    return `run \`${command}\` in the background, once, and end your turn: it ends when ${until}, however long that takes, and that starts your next turn.`
  // In 9 of 9 real Codex sessions these words held the turn until the approval; naming the `final`
  // channel is what does it (28 December 2026). Codex ends an empty poll after five minutes whatever is
  // asked (`background_terminal_max_timeout`), and one without a time for `wait` asked every 30 s.
  if (agent === "codex")
    return `run \`${command}\` and do not send a message to the \`final\` channel while it runs: a final message ends your turn, and nothing starts the next one when ${until}. An empty output with a \`session_id\` means it still waits: call \`write_stdin\` on that \`session_id\` with empty \`chars\` and \`yield_time_ms: 3600000\`. Where a call hands back a \`cell_id\` instead, call \`wait\` on it, with \`yield_time_ms: 3600000\` too. Do that again until the command has exited. Then follow its reply; that is the rest of this task.`
  return `run \`${command}\` and stay in this turn until ${until}: when your shell hands back while it still runs, keep waiting on that same command, and run it again each time it says it is still waiting. Your work is not done while it runs, and nothing starts your next turn when it ends. Only if you have to end your turn before that, tell the person once to send you any message afterwards.`
}

/** The words for the wait on the person's decision in the App. */
export const personWait = (ctx: Ctx): string =>
  waitWords(ctx, `${GATE_WAIT} --json`, "the person approves, comments or requests changes")

/** Whether this session waits for the person's decision in the App with `gate wait`. */
export function waitsOutside(
  ctx: Ctx,
  task: Pick<Task, "repoId" | "slug" | "repoRoot" | "answers" | "approvals">,
): boolean {
  return outsideApp(ctx, task) && !approvesInAgent(task)
}
