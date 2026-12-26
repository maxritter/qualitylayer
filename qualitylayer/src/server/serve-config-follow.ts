import { join } from "node:path"
import { readConfig } from "../core/config.ts"
import type { Ctx } from "../ctx.ts"
import type { idleDeadline } from "./agent-sessions.ts"
import type { RunAttachments } from "./runs.ts"
import { markUsageDirty } from "./usage.ts"
import type { Hub } from "./watch.ts"

/**
 * Settings written outside the App's own save (`qualitylayer settings set`, an agent) take effect
 * as a save does: sessions re-read their idle stop and capabilities, and usage re-reads changed
 * agents. The runtime watcher hears config.json and tells open pages itself.
 */
export function followConfigWrites(
  ctx: Ctx,
  hub: Hub,
  runs: RunAttachments,
  idleStop: ReturnType<typeof idleDeadline>,
): () => void {
  const path = join(ctx.home, "config.json")
  let agents: string | undefined
  void readConfig(ctx)
    .then((config) => {
      agents ??= JSON.stringify(config.agents)
    })
    .catch(() => {})
  return hub.observe((event) => {
    if (event.path !== path) return
    void (async () => {
      const current = JSON.stringify((await readConfig(ctx)).agents)
      if (agents !== undefined && current !== agents) markUsageDirty()
      agents = current
      await runs.refreshCapabilities()
      idleStop.start()
    })().catch(() => {})
  })
}
