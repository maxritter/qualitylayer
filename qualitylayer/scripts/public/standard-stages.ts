// The open copies in `factory/` of what QualityLayer tells an agent: the text of a task, a part for
// each of Standard's stages, and the briefs of its own reviews, for a person to read, copy and change. Written
// by `bun run sync:components`, so the two never drift.

import { readFile, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { COMPONENTS_ROOT, PACKAGE_ROOT } from "./factory-components.ts"

/** Standard's stages, each with its title and its part of the text. */
const STAGES: Record<string, { title: string; part: string }> = {
  plan: { title: "Plan", part: "Agree" },
  implement: { title: "Implement", part: "Build" },
  verify: { title: "Verify", part: "Show" },
}
/** The reviews QualityLayer runs itself, by the folder of their open component. */
const REVIEWS: Record<string, string> = {
  design: "artifact-check",
  independent: "judge",
  plan: "cross-review",
  "second-opinion": "another-review",
  security: "quality-security",
}

const phase = (name: string): Promise<string> =>
  readFile(join(PACKAGE_ROOT, "src/workflow/phases", `${name}.md`), "utf8")

/** One part of the text, by its heading. */
function partOf(text: string, heading: string): string {
  const part = text.split(/^## /m).find((each) => each.startsWith(`${heading}\n`))
  if (part === undefined) throw new Error(`The text of a task has no part "${heading}"`)
  return part.slice(heading.length).trim()
}

/** Each copy as it has to read now, by its file. */
export async function standardStageTexts(): Promise<Map<string, string>> {
  const text = (await phase("task"))
    .replaceAll("{plan_doc}", "01-plan.md")
    .replaceAll("{implement_doc}", "02-implement.md")
    .replaceAll("{plan_page_name}", "page-plan")
    .replaceAll("{result_page_name}", "page-verify")
  const texts = new Map<string, string>()
  for (const [stage, { title, part }] of Object.entries(STAGES))
    texts.set(
      join(COMPONENTS_ROOT, `blueprints/standard/stages/${stage}.md`),
      `# ${title}\n\n${partOf(text, part)}\n`,
    )
  for (const [review, name] of Object.entries(REVIEWS))
    texts.set(
      join(COMPONENTS_ROOT, `reviews/${review}/brief.md`),
      `${(await phase(name)).trimEnd()}\n`,
    )
  return texts
}

if (import.meta.main)
  for (const [path, text] of await standardStageTexts()) await writeFile(path, text)
