// The message on screen that an agent asks for a permission. It goes the moment the person answered, and
// stays away while they answer in the agent's own window, whose last lines it would cover.

import { toast } from "sonner"
import type { ApprovalAnswer } from "../core/conversation/types.ts"

type Run = { id: string; generation: number }

export const permissionToastId = ({ id, generation }: Run): string =>
  `permission:${id}:${generation}`

/** The agent needs a moment to ask in its own window; until then its run does not wait for anybody. */
const ASKS_AGAIN_MS = 30_000

/** Runs whose request the person took to the terminal, and when; until that wait is over. */
const handedOver = new Map<string, number>()

/** The person answered a request in the App, or took it to the agent's own window. */
export function permissionAnswered(run: Run, { behavior }: ApprovalAnswer, now = Date.now()): void {
  const id = permissionToastId(run)
  if (behavior === "terminal") handedOver.set(id, now)
  toast.dismiss(id)
}

/** Whether the person is in the agent's own window already for what it asks now. */
export const answersInTerminal = (run: Run & { pendingApproval?: unknown }): boolean =>
  run.pendingApproval === undefined && handedOver.has(permissionToastId(run))

/** Forgets each run whose wait is over: its next request is told again. */
export function waitsNow(ids: ReadonlySet<string>, now: number): void {
  for (const [id, at] of handedOver)
    if (!ids.has(id) && now - at > ASKS_AGAIN_MS) handedOver.delete(id)
}
