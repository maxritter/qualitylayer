// DOCUMENTS.md is the reference for the step documents: a section a schema has and the reference does not
// name leaves its reader unable to tell what a document holds.

import { expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { schemas } from "../../src/core/docs/schema.ts"

/** The schemas, by the document whose part of DOCUMENTS.md must name their sections. */
const STEP_SCHEMAS: Record<string, string> = {
  plan: "01-plan.md",
  "plan-bugfix": "01-plan.md",
  "plan-adopted": "01-plan.md",
  // The helpers' reports belong to the Plan step: its part of the reference names their sections.
  research: "01-plan.md",
  implement: "02-implement.md",
  verify: "03-verify.md",
}

const reference = readFileSync(join(import.meta.dir, "../../DOCUMENTS.md"), "utf8")

/** The text of one document's part of the reference: from its `###` heading to the next heading. */
function partOf(document: string): string {
  const start = reference.indexOf(`### \`${document}\``)
  if (start === -1) return ""
  const rest = reference.slice(reference.indexOf("\n", start) + 1)
  const end = rest.search(/^#{2,3} /m)
  return end === -1 ? rest : rest.slice(0, end)
}

test("every step schema is checked here", () => {
  expect(Object.keys(schemas).sort()).toEqual(Object.keys(STEP_SCHEMAS).sort())
})

test("DOCUMENTS.md names, in each document's part, every section its schema has", () => {
  const missing: string[] = []
  for (const [name, document] of Object.entries(STEP_SCHEMAS)) {
    const part = partOf(document)
    expect(part, `${document} has a part in DOCUMENTS.md`).not.toBe("")
    for (const { heading } of schemas[name]?.sections ?? [])
      if (!part.includes(heading)) missing.push(`${heading} (${name}, in ${document})`)
  }
  expect(missing, `DOCUMENTS.md does not mention: ${missing.join("; ")}`).toEqual([])
})
