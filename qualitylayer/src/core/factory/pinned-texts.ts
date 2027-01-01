// The factory's own words, read once when a task starts and kept with its run: the texts of its
// stages, workers and reviews by file path, and what its blocks and components ask for by ref.

import { createHash } from "node:crypto"
import type { Ctx } from "../../ctx.ts"
import {
  type ComponentRef,
  type ComponentScope,
  type FactorySpec,
  STANDARD_FACTORY_ID,
} from "../../factory-contracts.ts"
import type { RawTreeFile } from "./components/digest.ts"
import type { ParsedComponent } from "./components/manifest.ts"
import { resolveComponent } from "./components/resolve.ts"
import { stagePage } from "./page-schema.ts"
import { personalDir } from "./personal-dir.ts"
import { readBuiltinBlueprintFiles } from "./standard.ts"

/** A Markdown file's body: no front matter, and no title (the brief gives it one). */
function bodyOf(content: string): string {
  const lf = unixLines(content)
  const end = lf.startsWith("---\n") ? lf.indexOf("\n---\n", 3) : -1
  return (end === -1 ? lf : lf.slice(end + 5)).trim().replace(/^# .*(?:\n+|$)/, "")
}

function namedFiles(spec: FactorySpec): string[] {
  const stages = Object.values(spec.blueprint.stages)
  return [
    ...stages.map((stage) => stage.promptFile),
    ...Object.values(spec.workers).map((worker) => worker.instructionsFile),
    ...Object.values(spec.reviews).map((review) => review.briefFile),
  ].filter((path): path is string => path !== undefined)
}

function namedComponents(spec: FactorySpec): ComponentRef[] {
  const stages = Object.values(spec.blueprint.stages)
  const refs = [
    ...stages.flatMap((stage) =>
      (stage.planSections ?? []).flatMap((edit) =>
        edit.op === "component" ? [edit.component] : [],
      ),
    ),
    ...stages.flatMap((stage) => [
      ...(stage.buildBlocks ?? []),
      ...(stage.verifyBlocks ?? []),
      ...(stage.component ? [stage.component] : []),
      ...(stagePage(stage)?.sections.flatMap(({ block }) => block ?? []) ?? []),
    ]),
    ...Object.values(spec.reviews).flatMap((review) =>
      review.component ? [review.component] : [],
    ),
  ]
  return [...new Set(refs)] as ComponentRef[]
}

/** What one component asks for: its prompt or review brief, or its own description. */
function componentText(component: ParsedComponent): string {
  const file = component.rawFiles["prompt.md"] ?? component.rawFiles["brief.md"]
  return file
    ? bodyOf(file.content)
    : (component.planBlock?.hint ?? component.descriptor.description ?? "")
}

/**
 * Until version 18: the stage texts every 16.0 version shipped with Standard, by hash. A copy made then
 * holds them unchanged; served beside today's text they would tell the agent the old way of working.
 */
const EARLIER_STANDARD: ReadonlySet<string> = new Set([
  "04f54f1403486a10",
  "05bc18c627e4e215",
  "0b8b12e2026a17d6",
  "0fdfcaf8fe04ab2d",
  "10daaf2fcf98a478",
  "16a9338562b24642",
  "191ebe6eee22b69c",
  "1ab7598332ad84da",
  "295e691be9d120e7",
  "2ea31fe58426e148",
  "464e087585a4f65a",
  "46d9261b9612920e",
  "4ff2fe6620ac333d",
  "5481e063de35d15f",
  "55a47656414c7223",
  "5f6356f278ea524a",
  "8ab2c542d3dd1c33",
  "917e2dc9b089f4db",
  "a292f2fdaa0f2da3",
  "a6e0d913a2c688f4",
  "ac39230f7c9f72d8",
  "ae6b96d3962a0149",
  "cc56b7690640aa5f",
  "d5037cac8603cf88",
  "d5d45ce68b151d3a",
  "e7f252d12900e2d2",
  "ea03f0c225608fbb",
  "ff7aa93f8ed6d120",
])

const unixLines = (text: string): string => text.replaceAll("\r\n", "\n")

/**
 * Standard's own stages say what the task's text says, so they are left out: a copy of Standard adds
 * only the files its owner changed.
 */
function addsNothing(spec: FactorySpec, path: string, file: RawTreeFile): boolean {
  if (spec.builtIn && spec.id === STANDARD_FACTORY_ID) return true
  const text = unixLines(file.content)
  if (unixLines(readBuiltinBlueprintFiles("standard").files[path]?.content ?? "") === text)
    return true
  return EARLIER_STANDARD.has(createHash("sha256").update(text).digest("hex").slice(0, 16))
}

/**
 * A component a pinned factory names: a personal factory's own first, then the repository's, whose
 * pages may name blocks there. Whoever draws or runs it compares the digest with the pinned one.
 */
export async function resolvePinnedComponent(
  ctx: Ctx,
  checkoutRoot: string,
  scope: ComponentScope,
  { relDir }: Pick<FactorySpec, "relDir">,
  ref: ComponentRef,
): Promise<ParsedComponent | null> {
  const personal = personalDir(relDir)
  const own = personal && (await resolveComponent(ctx, checkoutRoot, { ...scope, personal }, ref))
  return own || resolveComponent(ctx, checkoutRoot, scope, ref)
}

/** What every worker is told of the factory's skills: each by what it is for, to open when it is. */
function skillLines({ skills = [], relDir }: FactorySpec): string {
  if (skills.length === 0) return ""
  return [
    "This factory has know-how of its own. Open a file when your work is what it is for:",
    ...skills.map(
      ({ name, description, file }) => `- ${name}: ${description} (\`${relDir}/${file}\`)`,
    ),
  ].join("\n")
}

/** The texts a run keeps. `files` are the factory's, with those it inherits. */
export async function pinnedTextsOf(
  ctx: Ctx,
  checkoutRoot: string,
  scope: ComponentScope,
  spec: FactorySpec,
  files: Readonly<Record<string, RawTreeFile>>,
): Promise<Record<string, string>> {
  const texts: Record<string, string> = {}
  for (const path of namedFiles(spec)) {
    const file = files[path]
    if (file && !addsNothing(spec, path, file)) texts[path] = bodyOf(file.content)
  }
  const own = Object.entries(files).filter(([path]) => /^(?:scripts|skills)\//.test(path))
  for (const [path, { content }] of own) texts[path] = content
  const know = skillLines(spec)
  for (const { instructionsFile } of know === "" ? [] : Object.values(spec.workers))
    texts[instructionsFile] = [texts[instructionsFile], know].filter(Boolean).join("\n\n")
  for (const ref of namedComponents(spec)) {
    const component = await resolvePinnedComponent(ctx, checkoutRoot, scope, spec, ref)
    if (component) texts[ref] = componentText(component)
  }
  return Object.fromEntries(Object.entries(texts).filter(([, text]) => text !== ""))
}
