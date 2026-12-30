// `qualitylayer component preview <name|ref|path>`: a component's section with its example data or
// the data of a file.
import {
  renderFallbackMarkdown,
  resolveComponent,
  resolveSectionData,
  validateComponentTree,
} from "../../core/factory/index.ts"
import { type Ctx, ok, type Result } from "../../ctx.ts"
import type { ComponentRenderSpec, ComponentSectionView } from "../../factory-contracts.ts"
import {
  holdsComponent,
  normalizeComponentRefInput,
  pathFromCheckout,
  readComponentFolder,
} from "./component-shared.ts"
import {
  bad,
  type CheckoutScope,
  flagValue,
  positionalArgs,
  resolveScope,
} from "./factory-cli-shared.ts"

type Previewed = NonNullable<Awaited<ReturnType<typeof resolveComponent>>>

/** The component a target names: the folder at that path, or the one its ref resolves to. */
async function previewedComponent(
  ctx: Ctx,
  scope: CheckoutScope,
  target: string,
): Promise<Previewed | null> {
  const candidatePath = pathFromCheckout(scope.root, target)
  if (await holdsComponent(ctx, candidatePath)) {
    const { files, folderName } = await readComponentFolder(ctx, candidatePath)
    return validateComponentTree({
      ref: `local/${folderName}`,
      origin: "local",
      folderName,
      relDir: target,
      rawFiles: files,
    })
  }
  return resolveComponent(
    ctx,
    scope.root,
    { projectId: scope.projectId, checkoutId: scope.checkoutId },
    normalizeComponentRefInput(scope.root, target),
  )
}

/** The section's data: `--data <file>`, else the component's own example. */
async function previewData(
  ctx: Ctx,
  root: string,
  dataPath: string | undefined,
  example: unknown,
): Promise<Result<unknown>> {
  if (!dataPath) return ok(example)
  const absData = pathFromCheckout(root, dataPath)
  if (!(await ctx.fs.exists(absData))) return bad(`Data file not found: ${dataPath}`)
  try {
    return ok(JSON.parse(await ctx.fs.readFile(absData)) as unknown)
  } catch (cause) {
    return bad(
      `Invalid JSON in ${dataPath}: ${cause instanceof Error ? cause.message : String(cause)}`,
    )
  }
}

/** The data as the section shows it; without any, what the component reads from its own prompt. */
function shownData(parsed: Previewed, render: ComponentRenderSpec, data: unknown) {
  if (data === null)
    return resolveSectionData({
      render,
      source: parsed.descriptor.dataSource ?? "markdown",
      markdown: parsed.rawFiles["prompt.md"]?.content ?? "",
      file: null,
    })
  const spec = render.tier === 1 ? render.tree : render.fallback
  return { data, fallbackMarkdown: renderFallbackMarkdown(spec, data), diagnostics: [] }
}

function sectionReply(
  parsed: Previewed,
  render: ComponentRenderSpec,
  data: unknown,
  theme: "light" | "dark",
): Result<unknown> {
  const shown = shownData(parsed, render, data)
  const view: ComponentSectionView = {
    component: parsed.descriptor.ref,
    componentDigest: parsed.descriptor.digest,
    title: parsed.descriptor.title,
    render,
    data: shown.data,
    fallbackMarkdown: shown.fallbackMarkdown,
    readOnly: true,
  }
  return {
    ok: true,
    data: {
      ...view,
      theme,
      diagnostics: [...parsed.descriptor.diagnostics, ...shown.diagnostics],
    },
    terminalText: `# ${view.title} (${view.component})\n\n${view.fallbackMarkdown}`,
  }
}

export async function handlePreview(ctx: Ctx, args: string[]): Promise<Result<unknown>> {
  const scope = await resolveScope(ctx)
  const target = positionalArgs(args, ["--data", "--theme"])[0]
  if (!target) return bad("component preview requires <path|ref>")
  const theme = flagValue(args, "--theme") === "dark" ? "dark" : "light"
  const parsed = await previewedComponent(ctx, scope, target)
  if (!parsed) return bad(`Component "${target}" not found`)
  const read = await previewData(ctx, scope.root, flagValue(args, "--data"), parsed.example)
  if (!read.ok) return read
  if (parsed.renderSpec) return sectionReply(parsed, parsed.renderSpec, read.data, theme)
  const own = ["prompt.md", "brief.md", "SKILL.md"].find((name) => parsed.rawFiles[name])
  const fallback = own ? (parsed.rawFiles[own]?.content ?? "") : ""
  return ok({
    component: parsed.descriptor.ref,
    theme,
    render: null,
    data: read.data,
    fallbackMarkdown: fallback,
    diagnostics: parsed.descriptor.diagnostics,
  })
}
