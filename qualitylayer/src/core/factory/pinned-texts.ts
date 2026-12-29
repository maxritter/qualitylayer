// The factory's own words, read once when a task starts and kept with its run: the texts of its
// stages, workers and reviews by file path, and what its blocks and components ask for by ref.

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
  const lf = content.replaceAll("\r\n", "\n")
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
 * Standard's built-in stages say what the workflow's own text says, so they are left out: a copy of
 * Standard adds only the files its owner changed.
 */
function addsNothing(spec: FactorySpec, path: string, file: RawTreeFile): boolean {
  if (spec.builtIn && spec.id === STANDARD_FACTORY_ID) return true
  return readBuiltinBlueprintFiles("standard").files[path]?.content === file.content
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

export async function pinnedTextsOf(
  ctx: Ctx,
  checkoutRoot: string,
  scope: ComponentScope,
  spec: FactorySpec,
  rawFiles: Readonly<Record<string, RawTreeFile>>,
): Promise<Record<string, string>> {
  const texts: Record<string, string> = {}
  for (const path of namedFiles(spec)) {
    const file = rawFiles[path]
    if (file && !addsNothing(spec, path, file)) texts[path] = bodyOf(file.content)
  }
  for (const ref of namedComponents(spec)) {
    const component = await resolvePinnedComponent(ctx, checkoutRoot, scope, spec, ref)
    if (component) texts[ref] = componentText(component)
  }
  return Object.fromEntries(Object.entries(texts).filter(([, text]) => text !== ""))
}
