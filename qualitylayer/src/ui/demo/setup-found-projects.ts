// The repositories Setup finds in the demo's agents' history. Made-up folders; none is on any disk.

import type { FoundProject } from "../../core/agents/history.ts"

const DAY = 86_400_000

/** A folder worked in so many days ago; anything within the last week counts as recent. */
const worked = (
  now: number,
  folder: string,
  daysAgo: number,
  row: Pick<FoundProject, "sessions" | "agents">,
): FoundProject => ({
  path: `/Users/you/code/${folder}`,
  sessions: row.sessions,
  lastAt: now - daysAgo * DAY,
  agents: row.agents,
  recent: daysAgo <= 7,
})

/** The story (`?story`) finds the projects its day is in: acme/platform, acme/payments and the website. */
const tellsStory = () =>
  typeof location !== "undefined" && new URLSearchParams(location.search).has("story")

/** Three worked in this week or last, one a while ago. */
export function demoFoundProjects(now = Date.now()): FoundProject[] {
  const between = tellsStory()
    ? [
        worked(now, "payments", 3, { sessions: 23, agents: ["claude-code", "codex"] }),
        worked(now, "website", 4, { sessions: 18, agents: ["claude-code", "opencode"] }),
      ]
    : [
        worked(now, "web", 4, { sessions: 18, agents: ["claude-code", "grok"] }),
        worked(now, "infra", 6, { sessions: 9, agents: ["codex", "antigravity", "copilot"] }),
      ]
  return [
    worked(now, "platform", 2, { sessions: 42, agents: ["claude-code", "codex", "cursor"] }),
    ...between,
    worked(now, "docs-site", 21, { sessions: 2, agents: ["claude-code", "pi"] }),
  ]
}
