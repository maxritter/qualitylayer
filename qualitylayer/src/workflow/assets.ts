// Readable workflow composition. Development uses these imports directly; official
// clients carry the exact-version bundle generated from the same public inputs.

import artifactSkill from "../skills/ql-artifact/SKILL.md" with { type: "text" }
import chatSkill from "../skills/ql-chat/SKILL.md" with { type: "text" }
import manageSkill from "../skills/ql-manage/SKILL.md" with { type: "text" }
import qualitySkill from "../skills/ql-quality/SKILL.md" with { type: "text" }
import skill from "../skills/ql-workflow/SKILL.md" with { type: "text" }
import artifactTemplate from "./artifacts/artifact.html.tmpl" with { type: "text" }
import pageTemplate from "./artifacts/page.html.tmpl" with { type: "text" }
import wireframeTemplate from "./artifacts/wireframe.html.tmpl" with { type: "text" }
import anotherReview from "./phases/another-review.md" with { type: "text" }
import artifactAuthoring from "./phases/artifact-authoring.md" with { type: "text" }
import artifactCheck from "./phases/artifact-check.md" with { type: "text" }
import crossReview from "./phases/cross-review.md" with { type: "text" }
import crossReviewRound from "./phases/cross-review-round.md" with { type: "text" }
import judge from "./phases/judge.md" with { type: "text" }
import lineQuestion from "./phases/line-question.md" with { type: "text" }
import qualitySecurity from "./phases/quality-security.md" with { type: "text" }
import review from "./phases/review.md" with { type: "text" }
import reviewTriage from "./phases/review-triage.md" with { type: "text" }
import ship from "./phases/ship.md" with { type: "text" }
import showMe from "./phases/show-me.md" with { type: "text" }
import stageReview from "./phases/stage-review.md" with { type: "text" }
import task from "./phases/task.md" with { type: "text" }

/** True in a development build and in the tests; a release build is compiled with this defined false. */
declare const QUALITYLAYER_DEV_BUILD: boolean | undefined
export const isDevBuild: boolean =
  typeof QUALITYLAYER_DEV_BUILD === "undefined" || QUALITYLAYER_DEV_BUILD

/** The texts an agent or a helper reads, by name. */
const phases: Record<string, string> = {
  // What an agent gets for a task, once, from the request to the finished change (core/task-text.ts).
  task,
  // The fresh readers `done` hands out (core/done/review-briefs.ts), and one a factory's stage asks for.
  judge,
  "quality-security": qualitySecurity,
  "stage-review": stageReview,
  // Another agent's look at the Plan or the change (core/review/cross.ts).
  "cross-review": crossReview,
  "cross-review-round": crossReviewRound,
  "artifact-authoring": artifactAuthoring,
  "artifact-check": artifactCheck,
  // A review-only task: a change that already exists.
  review,
  ship,
  "review-triage": reviewTriage,
  "show-me": showMe,
  // A question on a line of the change, answered by a fresh read-only helper (review/answers.ts).
  "line-question": lineQuestion,
  // One more review asked from the Review workspace (review/another.ts).
  "another-review": anotherReview,
}

const templates: Record<string, string> = {
  artifact: artifactTemplate,
  page: pageTemplate,
  wireframe: wireframeTemplate,
}

/** One text, or undefined for a name that has none. */
export const phaseText = (name: string): string | undefined => {
  const text = phases[name]
  return text === undefined ? undefined : `${text.trimEnd()}\n`
}
/** One page template: `artifact`, `wireframe`, or `page` for the page of a stop. */
export const templateText = (name: string): string | undefined => templates[name]
export const skillText = (): string => skill
export const artifactSkillText = (): string => artifactSkill
export const manageSkillText = (): string => manageSkill
export const qualitySkillText = (): string => qualitySkill
export const chatSkillText = (): string => chatSkill

/** The texts a human can print with `qualitylayer show <name>` in a development build. */
export const PHASES = Object.keys(phases)

/**
 * Static phase, template and skill composition, keyed by stable asset id.
 * Native/bootstrap inputs and runtime composition sources are also recorded by the bundle generator.
 */
export function everyText(): Record<string, string> {
  const all: Record<string, string> = {}
  for (const name of PHASES) all[`phase:${name}`] = phaseText(name) as string
  for (const [name, text] of Object.entries(templates)) all[`template:${name}`] = text
  all["skill:main"] = skill
  all["skill:artifact"] = artifactSkill
  all["skill:manage"] = manageSkill
  all["skill:quality"] = qualitySkill
  all["skill:chat"] = chatSkill
  return all
}
