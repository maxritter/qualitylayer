// The demo task as the server reads it, before a moment's own state: who works and what is written. The areas beside
// this file add what a moment shows.

import { type DocRole, taskFiles } from "../../../core/docs/names.ts"
import { implementPrompt } from "../../../core/handoff/prompt.ts"
import type { TaskDetail } from "../../api.ts"
import { DEMO_TASK_ID, ON_STANDARD } from "../identity.ts"
import { ME } from "../person.ts"

const SLUG = "usage-based-billing"
const PROJECT = "acme/platform"
const HOUR = 60 * 60_000

const NAMES = { "claude-code": "Claude Code", codex: "Codex", other: "Other agent" } as const

/** What a build can start with: a prompt for each agent, in the CLI's own words. */
export const implementStart = (slug = SLUG): NonNullable<TaskDetail["implementStart"]> => ({
  agents: (["claude-code", "codex", "other"] as const).map((agent) => {
    const { prompt, advice } = implementPrompt(
      { slug },
      agent === "other" ? "unknown" : agent,
      "",
      { slices: 0, tasks: 0 },
    )
    return { agent, name: NAMES[agent], prompt, advice }
  }),
})

export function billingBase(written: (role: DocRole) => boolean, now: number): TaskDetail {
  return {
    ...ON_STANDARD,
    id: DEMO_TASK_ID,
    answers: "app",
    title: "Usage-based billing",
    project: "platform",
    projectName: PROJECT,
    slug: SLUG,
    type: "feature",
    files: taskFiles(PROJECT, SLUG, "feature", written),
    overrides: [],
    stage: "plan",
    verifyMode: null,
    iterations: 0,
    created: now - 26 * HOUR,
    dir: `/home/dev/.qualitylayer/projects/platform/tasks/${SLUG}`,
    archived: false,
    branch: "feat/usage-billing",
    gate: null,
    session: null,
    helpers: [],
    action: null,
    waitingSince: null,
    closing: null,
    flow: {
      planReview: true,
      changeSecondOpinion: true,
    },
    implementStart: null,
    docs: [],
    comments: [],
    events: [],
    prDescription: null,
    showMe: [],
    evidence: [],
    pr: null,
    me: ME,
  }
}
