// Every "Settings › X" and "Factories › Standard › X" we tell a person or an agent names a place
// that exists: X is read from the App's own sections and Standard's own controls, so renaming one
// fails here until each message, skill and guide follows.
import { describe, expect, test } from "bun:test"
import { readdirSync, readFileSync, statSync } from "node:fs"
import { join } from "node:path"
import { parse } from "yaml"
import { readBuiltinBlueprintFiles } from "../../src/core/factory/index.ts"
import { paramLabel } from "../../src/ui/factory/standard-config.ts"
import { SECTIONS } from "../../src/ui/settings/sections.ts"

const REPO = join(import.meta.dir, "../../..")
const ROOTS = [
  "README.md",
  "factory",
  "docs/docusaurus/docs",
  "docs/site/src",
  "qualitylayer/src",
] as const
const LEFT_OUT = new Set([
  // A drawing of a fictional product's own Settings.
  "qualitylayer/src/ui/demo/flagship-mockups.ts",
])

const standard = parse(readBuiltinBlueprintFiles("standard").files["factory.yaml"]?.content ?? "")
const controls = Object.entries(
  standard["x-qualitylayer"].parameters as Record<string, { advanced?: boolean; label?: string }>,
)
  .filter(([, def]) => def.advanced !== true)
  .map(([id, def]) => paramLabel({ id, ...def } as Parameters<typeof paramLabel>[0]))

/** What may follow each path, longest first so "Font size" is not read as "Font". */
const PLACES = {
  Settings: SECTIONS.map((section) => section.label),
  "Factories › Standard": controls,
}

function files(path: string): string[] {
  if (statSync(join(REPO, path)).isFile()) return [path]
  return readdirSync(join(REPO, path), { recursive: true, encoding: "utf8" })
    .map((name) => `${path}/${name.replaceAll("\\", "/")}`)
    .filter((name) => /\.(tsx?|mdx?|md|yaml|html)$/.test(name))
}

/** Source comments are notes to us, never shown: only their lines are skipped. */
const isComment = (file: string, line: string) =>
  /\.tsx?$/.test(file) && /^\s*(\/\/|\*|\/\*|\{\/\*)/.test(line)

/** The places a line names, without the Markdown around them. The Mac's own Settings are not ours. */
function wrongPlaces(line: string): string[] {
  const plain = line.replace(/[*`[\]]|\(\S*?\)(?= [›>→])/g, "")
  const wrong: string[] = []
  for (const [path, known] of Object.entries(PLACES))
    for (const match of plain.matchAll(new RegExp(`(?<!System )${path} [›>→] `, "g"))) {
      const rest = plain.slice(match.index + match[0].length)
      const names = known.some((name) => rest.startsWith(name))
      if (!names && !rest.startsWith("${") && !rest.startsWith("(?:"))
        wrong.push(`${path} › ${rest.slice(0, 40)}`)
    }
  return wrong
}

describe("places named in messages, skills and guides", () => {
  test("the reader finds a wrong place and lets a right one pass", () => {
    expect(wrongPlaces("change it in Settings › Workflow.")).toEqual(["Settings › Workflow."])
    expect(wrongPlaces("in [Settings](a.mdx#x) › Interaction")).toEqual(["Settings › Interaction"])
    expect(wrongPlaces("Factories › Standard › Approval cadence")).toHaveLength(1)
    expect(wrongPlaces("**Settings › General**, Factories › Standard › Second opinion")).toEqual([])
    expect(wrongPlaces("System Settings › Sharing")).toEqual([])
  })

  test("every one resolves", () => {
    const wrong = ROOTS.flatMap(files)
      .filter((file) => !LEFT_OUT.has(file))
      .flatMap((file) =>
        readFileSync(join(REPO, file), "utf8")
          .split("\n")
          .flatMap((line, at) =>
            isComment(file, line) ? [] : wrongPlaces(line).map((w) => `${file}:${at + 1}: ${w}`),
          ),
      )
    expect(wrong).toEqual([])
  })
})
