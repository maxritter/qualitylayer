// notifications list · clear: what the App's bell shows. Clearing removes the settled ones; what still
// waits for the person stays until it is answered.

import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { listAllTasks } from "../../server/api.ts"
import {
  clearNotifications,
  filterTasksByScope,
  readScopedNotifications,
} from "../../server/interaction-shell-notifications.ts"
import { strictArgs } from "./shared.ts"

export const NOTIFICATIONS_USAGE =
  "qualitylayer notifications list|clear [--project <id>] [--agent <id>]"

export async function notificationsCmd(ctx: Ctx, args: string[]): Promise<Result<unknown>> {
  const parsed = strictArgs(args, NOTIFICATIONS_USAGE, { values: ["project", "agent"] })
  if (!parsed.ok) return parsed
  const { words, values } = parsed.data
  const [verb = "list"] = words
  const { project = "", agent = "" } = values
  if (verb === "clear") {
    const cleared = await clearNotifications(ctx, project, agent)
    return ok({ cleared, message: `Cleared ${cleared}. What still waits for you stays.` })
  }
  if (verb !== "list") return err({ code: "bad_args", message: `usage: ${NOTIFICATIONS_USAGE}` })
  const all = await listAllTasks(ctx)
  const notifications = await readScopedNotifications(
    ctx,
    all,
    filterTasksByScope(all, project, agent),
  )
  const lines = notifications.map(
    (each) => `${each.state === "open" ? "waits" : "done"}  ${each.target.taskId}  ${each.text}`,
  )
  return {
    ok: true,
    data: { notifications },
    terminalText: lines.length > 0 ? lines.join("\n") : "No notifications.",
  }
}
