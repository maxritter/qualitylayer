// `qualitylayer design <subcommand>`: manage `kind: "design"` structured artifacts.
// Subcommands: init, inspect, apply --ops <file>, check, export --out <file>.

import { readFile, writeFile } from "node:fs/promises"
import { detectAgent } from "../../core/agents/detect.ts"
import { checkDesignModel } from "../../core/design/checks.ts"
import { opsGuide } from "../../core/design/op-guide.ts"
import type { DesignOp } from "../../core/design/schema.ts"
import { orderedScreens } from "../../core/design/screens.ts"
import {
  applyOpsToDesignDir,
  designArtifactDir,
  initDesignArtifact,
  readDesignDir,
} from "../../core/design/store.ts"
import { ownValue } from "../../core/own-value.ts"
import { resolveBoundRepo } from "../../core/paths.ts"
import { publishProductChange } from "../../core/product/changes.ts"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { parseArgs } from "./shared.ts"

export const DESIGN_USAGE =
  "qualitylayer design <init|inspect|apply|check|export> <artifact> [flags] [--json] [--if-match <rev>]"

const DESIGN_SUB_USAGE: Record<string, string> = {
  init: "qualitylayer design init <artifact> [--title <title>] [--purpose <purpose>]",
  inspect: "qualitylayer design inspect <artifact>",
  apply: "qualitylayer design apply <artifact> --ops <file.json> [--if-match <rev>]",
  check: "qualitylayer design check <artifact>",
  export: "qualitylayer design export <artifact> [--out <file>]",
}

function designHelp(sub: string | undefined, rest: string[]): Result<{ usage: string }> | null {
  if (!sub || sub === "--help" || sub === "-h") return ok({ usage: DESIGN_USAGE })
  if (!rest.includes("--help") && !rest.includes("-h")) return null
  const usage = ownValue(DESIGN_SUB_USAGE, sub) ?? DESIGN_USAGE
  return ok({ usage: sub === "apply" ? `${usage}\n${opsGuide()}` : usage })
}

const bad = (message: string): Result<never> => err({ code: "bad_args", message })

type DesignCmdCtx = {
  root: string
  name: string
  parsed: ReturnType<typeof parseArgs>
  ifMatch: string | undefined
}

async function cmdDesignInit(dc: DesignCmdCtx): Promise<Result<unknown>> {
  const title = typeof dc.parsed.flags.title === "string" ? dc.parsed.flags.title : undefined
  const purpose = typeof dc.parsed.flags.purpose === "string" ? dc.parsed.flags.purpose : undefined
  const made = await initDesignArtifact(dc.root, dc.name, { title, purpose })
  if (!made.ok) return made
  const { dir, revision, model } = made.data
  return ok({
    artifact: dc.name,
    path: dir,
    revision,
    screens: orderedScreens(model).map(({ id, name }) => ({ id, name })),
    message: `A lasting artifact: it is in the Library now, and Git sees its folder. Draw with qualitylayer design apply ${dc.name} --ops <file.json> --if-match ${revision} (qualitylayer design apply --help lists the operations), then look with qualitylayer artifact shot ${dc.name}.`,
  })
}

async function cmdDesignInspect(dc: DesignCmdCtx): Promise<Result<unknown>> {
  const dir = designArtifactDir(dc.root, dc.name)
  return dir.ok ? readDesignDir(dir.data, dc.root) : dir
}

async function cmdDesignApply(dc: DesignCmdCtx): Promise<Result<unknown>> {
  const dir = designArtifactDir(dc.root, dc.name)
  if (!dir.ok) return dir
  const opsSpec =
    typeof dc.parsed.flags.ops === "string" ? dc.parsed.flags.ops : dc.parsed.positional[1]
  if (!opsSpec) return bad("design apply requires --ops <file.json> (or inline JSON)")
  let raw: string
  try {
    raw = opsSpec.trim().startsWith("[") ? opsSpec : await readFile(opsSpec, "utf8")
  } catch {
    return bad(`could not read ops file "${opsSpec}"`)
  }
  let ops: DesignOp[]
  try {
    ops = JSON.parse(raw) as DesignOp[]
  } catch {
    return bad("ops input is not valid JSON")
  }
  return applyOpsToDesignDir(dir.data, ops, dc.ifMatch, dc.root)
}

async function cmdDesignCheck(dc: DesignCmdCtx): Promise<Result<unknown>> {
  const dir = designArtifactDir(dc.root, dc.name)
  if (!dir.ok) return dir
  const loaded = await readDesignDir(dir.data, dc.root)
  if (!loaded.ok) return loaded
  return ok({
    artifact: dc.name,
    revision: loaded.data.revision,
    ...checkDesignModel(loaded.data.model),
  })
}

async function cmdDesignExport(dc: DesignCmdCtx): Promise<Result<unknown>> {
  const dir = designArtifactDir(dc.root, dc.name)
  if (!dir.ok) return dir
  const loaded = await readDesignDir(dir.data, dc.root)
  if (!loaded.ok) return loaded
  // It brings the App's components along, so only a command that draws a design loads it.
  const { exportDesignInertHtml } = await import("../../core/design/export-html.ts")
  const html = exportDesignInertHtml(dc.name, loaded.data.model)
  const out = typeof dc.parsed.flags.out === "string" ? dc.parsed.flags.out : undefined
  if (out) {
    await writeFile(out, html, "utf8")
    return ok({ artifact: dc.name, out, bytes: html.length })
  }
  return ok({ artifact: dc.name, html, bytes: html.length })
}

const DESIGN_HANDLERS: Record<string, (dc: DesignCmdCtx) => Promise<Result<unknown>>> = {
  init: cmdDesignInit,
  inspect: cmdDesignInspect,
  apply: cmdDesignApply,
  check: cmdDesignCheck,
  export: cmdDesignExport,
}

/** Retain the old alias hint only for commands that do not manage structured designs. */
function renamedHint(args: string[]): Result<never> | null {
  if (!args[0] || ["--help", "-h"].includes(args[0]) || Object.hasOwn(DESIGN_HANDLERS, args[0]))
    return null
  const same = args.filter((arg) => arg !== "--json").join(" ")
  return bad(
    `"design" is now "artifact": run qualitylayer artifact${same === "" ? "" : ` ${same}`}`,
  )
}

export async function designCmd(ctx: Ctx, args: string[]): Promise<Result<unknown>> {
  const [sub, ...rest] = args
  const hint = renamedHint(args) ?? designHelp(sub, rest)
  if (hint !== null) return hint
  const repo = await resolveBoundRepo(ctx)
  if (!repo.ok) return repo
  const parsed = parseArgs(rest, ["title", "purpose", "ops", "if-match", "out"])
  const name = parsed.positional[0]
  if (!name) return bad(`Missing artifact name. ${DESIGN_USAGE}`)
  const ifMatch =
    typeof parsed.flags["if-match"] === "string" ? parsed.flags["if-match"] : undefined
  const handler = sub && Object.hasOwn(DESIGN_HANDLERS, sub) ? DESIGN_HANDLERS[sub] : undefined
  if (!handler) return bad(`unknown design subcommand "${sub}". ${DESIGN_USAGE}`)
  const result = await handler({ root: repo.data.root, name, parsed, ifMatch })
  if (result.ok && (sub === "init" || sub === "apply")) {
    const actor = detectAgent(ctx.env)
    await publishProductChange(ctx, repo.data.id, actor === "unknown" ? "CLI" : actor, "design")
  }
  return result
}
