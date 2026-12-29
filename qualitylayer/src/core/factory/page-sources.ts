// The pages a repository or a person gives every factory that has none of its own: `plan.md`,
// `implement.md` and `verify.md` in `.qualitylayer/pages/` and `~/.qualitylayer/pages/`. Stage by
// stage the first of these applies: the factory's own page, the repository's, the person's, Standard's.

import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import type {
  ComponentRef,
  ComponentScope,
  FactoryDiagnostic,
  FactorySpec,
  SharedPlace,
  SkippedPage,
  StagePage,
} from "../../factory-contracts.ts"
import { resolveContainedPath } from "../factory-runtime/paths.ts"
import { MAX_TEXT_FILE_BYTES } from "./components/digest.ts"
import {
  type ComponentReferenceSite,
  type PinnedComponentClosure,
  resolveFactoryComponentClosure,
} from "./components/expand.ts"
import { PAGE_NAMES, PAGE_SURFACES, sharedPageFile } from "./page-files.ts"
import { type PageOutline, type PageSurface, parsePageOutline } from "./page-outline.ts"

/** The same file on this machine; a link on the way there is refused. */
export const sharedPagePath = (
  ctx: Pick<Ctx, "home">,
  checkoutRoot: string,
  place: SharedPlace,
  surface: PageSurface,
): string =>
  place === "repository"
    ? resolveContainedPath(checkoutRoot, sharedPageFile(place, surface), { allowMissingLeaf: true })
    : resolveContainedPath(ctx.home, `pages/${PAGE_NAMES[surface]}`, { allowMissingLeaf: true })

/** A shared page's text; null while there is none. A link, a folder or a huge file throws. */
export async function readSharedPage(ctx: Ctx, path: string): Promise<string | null> {
  if (!(await ctx.fs.exists(path))) return null
  if (ctx.fs.readRegularFile === undefined) return ctx.fs.readFile(path)
  return new TextDecoder().decode(await ctx.fs.readRegularFile(path, MAX_TEXT_FILE_BYTES))
}

/** The building blocks an outline names, each to be found where the outline names it. */
export const pageSites = (
  outline: Pick<PageOutline, "sections">,
  file: string,
): ComponentReferenceSite[] =>
  outline.sections.flatMap(({ block, line }) =>
    block === null
      ? []
      : [{ ref: block as ComponentRef, expectedKinds: ["plan-block"], where: file, line }],
  )

export type SharedPage = {
  page: StagePage & { from: SharedPlace }
  surface: PageSurface
  /** What is wrong with it; a page with an error is left aside. */
  problems: FactoryDiagnostic[]
  components: PinnedComponentClosure
}

const pageProblem = (file: string, message: string, line = 1): FactoryDiagnostic => ({
  severity: "error",
  code: "ql.page",
  file,
  line,
  message,
  hint: "Fix this line of the page. Until then new tasks take the next page: the repository's, yours, Standard's.",
})

/** Where a shared page stands: the checkout, whose page it is and the stage it is for. */
type SharedPageAt = {
  checkoutRoot: string
  scope: ComponentScope
  place: SharedPlace
  surface: PageSurface
}

/** A shared page's text, checked with the building blocks it names. */
export async function checkSharedPage(
  ctx: Ctx,
  { checkoutRoot, scope, place, surface }: SharedPageAt,
  text: string,
): Promise<SharedPage> {
  const file = sharedPageFile(place, surface)
  const outline = parsePageOutline(text, surface)
  const problems = outline.problems.map(({ line, message }) => pageProblem(file, message, line))
  const { closure } = await resolveFactoryComponentClosure(
    ctx,
    checkoutRoot,
    scope,
    pageSites(outline, file),
    problems,
  )
  return { page: { file, from: place, text }, surface, problems, components: closure }
}

async function readShared(ctx: Ctx, at: SharedPageAt): Promise<SharedPage | null> {
  const { checkoutRoot, place, surface } = at
  const file = sharedPageFile(place, surface)
  let text: string | null
  try {
    text = await readSharedPage(ctx, sharedPagePath(ctx, checkoutRoot, place, surface))
  } catch (cause) {
    const why = cause instanceof Error ? cause.message : String(cause)
    return {
      page: { file, from: place, text: "" },
      surface,
      problems: [pageProblem(file, `This file cannot be read: ${why}`)],
      components: {},
    }
  }
  return text === null ? null : checkSharedPage(ctx, at, text)
}

/** The shared pages of a checkout that exist, in the order they apply. */
export async function sharedPages(
  ctx: Ctx,
  checkoutRoot: string,
  scope: ComponentScope,
): Promise<SharedPage[]> {
  const found = await Promise.all(
    PAGE_SURFACES.flatMap((surface) =>
      (["repository", "person"] as const).map((place) =>
        readShared(ctx, { checkoutRoot, scope, place, surface }),
      ),
    ),
  )
  return found.filter((each) => each !== null)
}

/**
 * The factory with a shared page on each plan, build and verify stage that has none of its own, and
 * the pages an error kept from applying. Without shared pages it is the same object.
 */
export async function withSharedPages(
  ctx: Ctx,
  checkoutRoot: string,
  scope: ComponentScope,
  spec: FactorySpec,
): Promise<{ spec: FactorySpec; skipped: SkippedPage[] }> {
  const pages = await sharedPages(ctx, checkoutRoot, scope)
  const skipped: SkippedPage[] = []
  const stages = { ...spec.blueprint.stages }
  let components = spec.components
  for (const stage of Object.values(stages)) {
    if (stage.page !== undefined) continue
    for (const shared of pages.filter((each) => each.surface === stage.surface)) {
      const [first] = shared.problems
      if (first === undefined) {
        stages[stage.id] = { ...stage, page: shared.page }
        // The factory's own block keeps its place before one of the same name in the repository.
        components = { ...shared.components, ...components }
        break
      }
      const { file, line = 1, message } = first
      skipped.push({ file, line, message })
    }
  }
  const same =
    components === spec.components &&
    Object.values(stages).every((stage) => stage === spec.blueprint.stages[stage.id])
  return {
    spec: same ? spec : { ...spec, components, blueprint: { ...spec.blueprint, stages } },
    skipped,
  }
}

const lacksPage = (spec: FactorySpec, surface: PageSurface) =>
  Object.values(spec.blueprint.stages).some(
    (stage) => stage.surface === surface && stage.page === undefined,
  )

/** The repository's page files that this factory takes, for its Git visibility. */
export async function repositoryPagesOf(
  ctx: Ctx,
  checkoutRoot: string,
  spec: FactorySpec,
): Promise<string[]> {
  const files = PAGE_SURFACES.filter((surface) => lacksPage(spec, surface)).map((surface) =>
    sharedPageFile("repository", surface),
  )
  const there = await Promise.all(files.map((file) => ctx.fs.exists(join(checkoutRoot, file))))
  return files.filter((_, at) => there[at])
}

/** What is wrong with the shared pages a factory would take; without one, with any of them. */
export async function sharedPageProblems(
  ctx: Ctx,
  checkoutRoot: string,
  scope: ComponentScope,
  spec?: FactorySpec,
): Promise<FactoryDiagnostic[]> {
  const pages = await sharedPages(ctx, checkoutRoot, scope)
  return pages
    .filter(({ surface }) => spec === undefined || lacksPage(spec, surface))
    .flatMap(({ problems }) => problems)
}

/** Where each of a factory's plan, build and verify stages takes its page from. */
export const pageSourcesOf = (spec: FactorySpec): { stage: string; page: StagePage | null }[] =>
  Object.values(spec.blueprint.stages)
    .filter((stage) => PAGE_SURFACES.some((surface) => surface === stage.surface))
    .map((stage) => ({ stage: stage.id, page: stage.page ?? null }))
