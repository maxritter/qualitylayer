// The open copies in `factory/` of Standard's stage texts and of the workflow's own review briefs: its
// phase texts as a person may read, copy and change them. Written from the phases by `bun run sync:components`, so the two
// never drift. The lines about Product knowledge stay out: a copied factory has none.

import { readFile, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { COMPONENTS_ROOT, PACKAGE_ROOT } from "./factory-components.ts"

const STAGES: Record<string, string[]> = {
  plan: ["plan", "_style"],
  "plan-bugfix": ["plan", "plan-bugfix", "_style"],
  implement: ["implement"],
  "implement-bugfix": ["implement", "implement-bugfix"],
  verify: ["verify"],
  "verify-bugfix": ["verify", "verify-bugfix"],
}
/** The reviews QualityLayer runs itself, by the folder of their open component. */
const REVIEWS: Record<string, string> = {
  design: "artifact-check",
  independent: "judge",
  plan: "cross-review",
  "second-opinion": "another-review",
  security: "quality-security",
}
const PRODUCT =
  /^(?:When the project has Product knowledge|For a Product decision|When the approved Plan cites Product records)/

const COPIES: [file: string, phases: string[]][] = [
  ...Object.entries(STAGES).map(([stage, phases]): [string, string[]] => [
    `blueprints/standard/stages/${stage}.md`,
    phases,
  ]),
  ...Object.entries(REVIEWS).map(([review, phase]): [string, string[]] => [
    `reviews/${review}/brief.md`,
    [phase],
  ]),
]

/** Each copy as it has to read now, by its file. */
export async function standardStageTexts(): Promise<Map<string, string>> {
  const texts = new Map<string, string>()
  for (const [file, phases] of COPIES) {
    const parts = await Promise.all(
      phases.map((name) =>
        readFile(join(PACKAGE_ROOT, "src/workflow/phases", `${name}.md`), "utf8"),
      ),
    )
    const paragraphs = parts.flatMap((part) => part.trimEnd().split("\n\n"))
    texts.set(
      join(COMPONENTS_ROOT, file),
      `${paragraphs.filter((text) => !PRODUCT.test(text)).join("\n\n")}\n`,
    )
  }
  return texts
}

if (import.meta.main)
  for (const [path, text] of await standardStageTexts()) await writeFile(path, text)
