// The permission request the demo's "waiting" moment shows, and the states its address can name.

import type { PendingApproval } from "../../core/conversation/types.ts"

/** A command long enough that the task's row has to cut it. */
const REPLAY =
  "bun run scripts/replay-payments.ts --from 2026-11-01 --to 2026-11-30 --with-timeouts --compare-with payments/november.csv"

/** `?permission=cut` asks for more than a request keeps, `?permission=edit` for a change to a file,
 * `?permission=alone` for more than it keeps in a session whose agent would not ask the person itself. */
const shown = (kind: "cut" | "edit" | "alone") =>
  typeof location !== "undefined" && location.search.includes(`permission=${kind}`)

/** The one request the "waiting" moment shows. */
export function demoApproval(agent: PendingApproval["agent"]): PendingApproval {
  return {
    id: "a1b2c3d4e5f60718293a4b5c6d7e8f90",
    agent,
    ...(shown("edit")
      ? { name: "Edit", tool: "edit", target: "services/payments/src/charge.ts" }
      : { name: "Bash", tool: "shell", target: REPLAY }),
    cut: shown("cut") || shown("alone"),
    cwd: "/Users/you/code/platform",
    canAllowSession: true,
    unanswered: shown("alone") ? "denied" : "asks",
    remembers: [shown("edit") ? "Edit(services/**)" : "bun run scripts/replay-payments.ts:*"],
    createdAt: new Date().toISOString(),
  }
}
