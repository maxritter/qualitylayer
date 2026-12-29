// `qualitylayer factory init | copy | eject`: a new factory in this checkout or, with `--personal`, on
// this computer for every repository, from a template or from a factory that exists.
import { join } from "node:path"
import { canonicalFactoryId } from "../../core/factory/discovery.ts"
import { copyFactory } from "../../core/factory/eject.ts"
import {
  BUILTIN_BLUEPRINT_NAMES,
  type BuiltinBlueprintName,
  computeGitVisibility,
  loadFactoryForCheckout,
  scaffoldFactoryDraft,
} from "../../core/factory/index.ts"
import { type OwnFolder, personalFolder, repositoryFolder } from "../../core/factory/personal.ts"
import { personalDir } from "../../core/factory/personal-dir.ts"
import { type Ctx, ok, type Result } from "../../ctx.ts"
import {
  type FactoryGitVisibility,
  type FactoryRef,
  STANDARD_FACTORY_ID,
} from "../../factory-contracts.ts"
import {
  bad,
  flagValue,
  positionalArgs,
  resolveScope,
  writeDraftFilesTo,
} from "./factory-cli-shared.ts"
import { strictArgs } from "./shared.ts"

export const COPY_USAGE =
  "qualitylayer factory copy [ref] [--as <name>] [--personal] [--overwrite] [--json]"
export const EJECT_USAGE =
  "qualitylayer factory eject <id> [--as <name>] [--personal] [--overwrite]"

/** A name a new factory may carry in a repository, apart from the reserved ones. */
const FACTORY_NAME = /^[a-z0-9][a-z0-9-]{0,62}$/
const isReserved = (name: string): boolean => name === "ql" || name === "standard"

type NewFactory = {
  name: string
  mode: "overlay" | "custom" | "eject"
  template: BuiltinBlueprintName
}

function parseMode(args: string[]): Result<NewFactory["mode"]> {
  const asked = flagValue(args, "--mode")
  if (args.includes("--extends") && asked && asked !== "overlay")
    return bad("--extends makes a thin overlay; leave out --mode or use --mode overlay.")
  const mode = asked ?? "overlay"
  if (mode !== "overlay" && mode !== "custom" && mode !== "eject") {
    return bad(`--mode must be overlay, custom, or eject (got "${mode}")`)
  }
  return ok(mode)
}

function parseInitArgs(args: string[]): Result<NewFactory> {
  const name = positionalArgs(args, ["--mode", "--template"])[0]?.replace(/^local\//, "")
  if (!name || !FACTORY_NAME.test(name)) {
    return bad("factory init requires a valid lowercase kebab-case <name>")
  }
  if (isReserved(name)) {
    return bad(`Factory name "${name}" is reserved; choose another name.`)
  }
  const mode = parseMode(args)
  if (!mode.ok) return mode
  const template = (flagValue(args, "--template") ?? "standard") as BuiltinBlueprintName
  if (!BUILTIN_BLUEPRINT_NAMES.includes(template)) {
    return bad(`--template must be one of: ${BUILTIN_BLUEPRINT_NAMES.join(", ")}`)
  }
  return ok({ name, mode: mode.data, template })
}

/** What Git makes of the new files, and what is left to do for the team to get them. */
function gitNote(overall: FactoryGitVisibility["overall"], name: string, dir: string): string {
  if (overall === "uncommitted") return `Git sees it. Commit ${dir}/ to share it.`
  if (overall === "ignored")
    return `Git ignores it. To share it, run \`qualitylayer factory check-ignore ${name} --apply\` and commit it.`
  return `git: ${overall}`
}

/** Where the new factory goes, what Git makes of its files there, and what is left to do. */
async function written(ctx: Ctx, root: string, folder: OwnFolder, name: string, files: string[]) {
  if (personalDir(folder.relDir) !== undefined)
    return { note: "Yours, for every repository on this computer." }
  const gitVisibility = await computeGitVisibility(ctx, root, files)
  return { gitVisibility, note: gitNote(gitVisibility.overall, name, folder.relDir) }
}

const newFolder = (ctx: Ctx, root: string, name: string, personal: boolean): OwnFolder =>
  personal ? personalFolder(ctx, name) : repositoryFolder(root, name)

export async function handleInit(ctx: Ctx, args: string[]): Promise<Result<unknown>> {
  const scope = await resolveScope(ctx)
  const parsed = parseInitArgs(args)
  if (!parsed.ok) return parsed
  const { name, mode, template } = parsed.data
  const ref: FactoryRef = {
    projectId: scope.projectId,
    checkoutId: scope.checkoutId,
    factoryId: name,
  }
  const personal = args.includes("--personal")
  const folder = newFolder(ctx, scope.root, name, personal)
  if (!args.includes("--force") && (await ctx.fs.exists(join(folder.root, folder.dir))))
    return bad(
      `Factory "${name}" already exists at ${folder.relDir}. Choose another name or pass --force to replace its files.`,
    )
  const draft = await scaffoldFactoryDraft(ctx, scope.root, { ref, mode, template })
  await writeDraftFilesTo(ctx, folder.root, folder.dir, draft.files)
  const files = draft.files.map(({ relPath }) => `${folder.relDir}/${relPath}`)
  // Read from the state home, a repository's factory of the same name stands in no personal one's way.
  const loaded = await loadFactoryForCheckout(ctx, personal ? ctx.home : scope.root, ref)
  const { note, ...git } = await written(ctx, scope.root, folder, name, files)
  return {
    ok: true,
    data: {
      factoryId: name,
      mode,
      template,
      valid: loaded.spec.valid,
      files,
      ...git,
    },
    terminalText: [
      `created: ${name} (${mode}, valid: ${String(loaded.spec.valid)})`,
      ...files.map((f) => `  ${f}`),
      note,
    ].join("\n"),
  }
}

export async function handleCopy(
  ctx: Ctx,
  args: string[],
  mode: "copy" | "eject",
): Promise<Result<unknown>> {
  const parsed = strictArgs(args, mode === "copy" ? COPY_USAGE : EJECT_USAGE, {
    values: ["as"],
    switches: ["overwrite", "personal"],
  })
  if (!parsed.ok) return parsed
  const { words, values, on } = parsed.data
  const scope = await resolveScope(ctx)
  const sourceId = canonicalFactoryId(words[0] ?? STANDARD_FACTORY_ID)
  const base = sourceId.split("/").at(-1)
  const [standardName, suffix] =
    mode === "copy" ? ["my-standard", "copy"] : ["team-standard", "ejected"]
  const targetName =
    values.as ?? (sourceId === STANDARD_FACTORY_ID ? standardName : `${base}-${suffix}`)
  if (!FACTORY_NAME.test(targetName) || isReserved(targetName)) {
    return bad(`Invalid target factory name "${targetName}"`)
  }
  const sourceRef: FactoryRef = {
    projectId: scope.projectId,
    checkoutId: scope.checkoutId,
    factoryId: sourceId,
  }
  const copy = await copyFactory(ctx, {
    root: scope.root,
    ref: sourceRef,
    target: targetName,
    overwrite: on("overwrite"),
    personal: on("personal"),
  })
  if (copy.collision)
    return bad(
      `Factory already exists at ${copy.target}. Choose a new --as name or confirm with --overwrite.`,
    )
  const { files } = copy
  const folder = newFolder(ctx, scope.root, targetName, on("personal"))
  const { note, ...git } = await written(ctx, scope.root, folder, targetName, files)
  return {
    ok: true,
    data: {
      sourceId,
      factoryId: targetName,
      destination: folder.relDir,
      files,
      ...git,
    },
    terminalText: `${mode === "copy" ? `copied ${sourceId} as` : "ejected"} runnable factory "${targetName}" to ${folder.relDir}/ (${files.length} files)\n${note}`,
  }
}
