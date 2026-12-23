// The build's task cards of the demo task, as the build session writes them into the agents' file of
// Implement (`agents/02-implement.md`): the Plan's four steps, the files each task really changes in the
// demo's code (`diffs.ts`) and what it was built from. The person never reads a card; they see the steps.

import { demoSliceFiles } from "./diffs.ts"
import { SLICES, type StoryStep, tasksOf } from "./story-data.ts"

const isTest = (path: string) => path.includes(".test.") || path.startsWith("tests/")

/** The files of one task, sources first. */
export const filesOfTask = (step: StoryStep, id: string) =>
  demoSliceFiles(step.n)
    .filter((file) => file.tasks.includes(id))
    .toSorted((a, b) => Number(isTest(a.path)) - Number(isTest(b.path)))

/** The test that proves a task: its own, else one of its step. */
export function testOf(step: StoryStep, id: string): string {
  const tests = (files: { path: string }[]) => files.map(({ path }) => path).find(isTest)
  return (
    tests(filesOfTask(step, id)) ??
    tests(demoSliceFiles(step.n)) ??
    "tests/integration/billing.test.ts"
  )
}

function card(step: StoryStep, { id, title }: { id: string; title: string }): string {
  const files = filesOfTask(step, id).map(({ path }) => `\`${path}\``)
  const test = testOf(step, id)
  return [
    `#### ${id} ${title}`,
    "",
    `- **Objective:** ${title}.`,
    `- **Files:** ${files.join(", ") || `\`${test}\``}`,
    `- **Test first:** \`${test}\` covers it; it fails today.`,
    `- **Done when:** ${title.charAt(0).toLowerCase()}${title.slice(1)} · verify: \`npm test -- ${test}\``,
    "",
  ].join("\n")
}

function stepText(step: StoryStep): string {
  const after = step.dependsOn?.map((n) => `Slice ${n}`).join(", ")
  return [
    `### Slice ${step.n}: ${step.title}`,
    "",
    step.words,
    "",
    ...(after === undefined ? [] : [`**Depends on:** ${after} (${step.dependsReason})`, ""]),
    "**Validation:** automated: `npm run test:integration -- billing` · manual: none",
    "",
    ...tasksOf(step).map((task) => card(step, task)),
  ].join("\n")
}

/** *Task cards* and *Proof order*: after which step each result can first be shown. */
export const cardsSections = (): string =>
  [
    "## Task cards",
    "",
    ...SLICES.map(stepText),
    "## Proof order",
    "",
    ...SLICES.flatMap((step) => step.points.map((n) => `- A${n} · after slice ${step.n}`)),
    "",
  ].join("\n")
