import { ownValue } from "../../core/own-value.ts"
import { cmdProductLibrary } from "./product-library.ts"
// `qualitylayer product <subcommand>`: manage `.qualitylayer/product/` workspace for humans & agents.
// Subcommands: init, import-makekit, status, doc get|set|sync-agent, personas list|set,
// initiative create, prd sync|list, check.

import { detectAgent } from "../../core/agents/detect.ts"
import { type RepoRef, resolveBoundRepo } from "../../core/paths.ts"
import { publishProductChange } from "../../core/product/changes.ts"
import { resolveProductKnowledgeRepo } from "../../core/product/knowledge-scope.ts"
import { isMakekitInstalled } from "../../core/product/makekit-availability.ts"
import { registerProject } from "../../core/task/store.ts"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { cmdProductDoc, cmdProductPersonas } from "./product-doc-cmds.ts"
import {
  cmdProductContext,
  cmdProductRead,
  cmdProductSearch,
  isProductReadCommand,
} from "./product-knowledge.ts"
import {
  cmdProductCheck,
  cmdProductImportMakekit,
  cmdProductInit,
  cmdProductInitiative,
  cmdProductPrd,
  cmdProductStatus,
  type ProductCmdCtx,
} from "./product-subcommands.ts"
import {
  cmdProductApply,
  cmdProductAsk,
  cmdProductCompare,
  cmdProductOpen,
  cmdProductOpenMakekit,
  cmdProductResearch,
  cmdProductStory,
} from "./product-workspace-cmds.ts"
import { parseArgs } from "./shared.ts"

export const PRODUCT_USAGE =
  "qualitylayer product <context|search|read|library|init|import-makekit|compare|apply|open-makekit|open|ask|status|doc|personas|initiative|prd|story|research|check> [args] [--json] [--if-match <rev>]"

const PRODUCT_SUB_USAGE: Record<string, string> = {
  library:
    "qualitylayer product library status | recent | preview <folder> | idea <folder> <story> --source-revision <rev> | <link|switch> <folder> --source-revision <rev> --if-match <rev> | new <name> --if-match <rev> | remove --if-match <rev> | restore <copyId> --if-match <rev>",
  context: "qualitylayer product context [query] [--json]",
  search:
    "qualitylayer product search [query] [--kind <kind>] [--related <ref>] [--limit <count>] [--cursor <cursor>] [--json]",
  read: "qualitylayer product read <ref> [--cursor <cursor>] [--json]",
  init: "qualitylayer product init [name] [--name <name>] [--brief <text>] [--artifact <slug>]",
  "import-makekit": "qualitylayer product import-makekit <folder> [--artifact <slug>]",
  compare: "qualitylayer product compare <folder> [--artifact <slug>]",
  apply:
    "qualitylayer product apply <folder> --if-match <comparison-revision> --select <all|comma-separated-change-IDs> [--use-source <comma-separated-conflicting-IDs>]",
  "open-makekit": "qualitylayer product open-makekit [folder]",
  open: "qualitylayer product open [prd|brief|personas|research|design|makekit] [record] [--browser|--no-open]",
  ask: "qualitylayer product ask <section> <request> [--id <record>] [--agent <agent>]",
  story:
    "qualitylayer product story <show|add-to-board|start> <ID> | edit <ID> <patch-json|--file path> --if-match <revision> | design <ID> [--artifact <name> --screen <id> | --remove]",
  research:
    "qualitylayer product research list | show ID | <link|unlink> ID STORY --if-match <revision>",
  status: "qualitylayer product status",
  doc: 'qualitylayer product doc <get [human|agent]|set <field> <value>|--file <path>|sync-agent>\n  fields: brief, designRules, productPrinciples, principles, targetUsers, goals (JSON: [{"goal":"…","measure":"…"}]), design (the name of the Product\'s own design)',
  personas: "qualitylayer product personas <list|set <json>|--file <path>>",
  initiative:
    "qualitylayer product initiative list | show <id> | create --name <name> [--id <id>] [--problem <text>] [--impact <text>] [--artifact <slug>]",
  prd: "qualitylayer product prd <sync|list> [--artifact <slug>]",
  check: "qualitylayer product check [--artifact <slug>]",
}

function productHelp(sub: string | undefined, rest: string[]): Result<{ usage: string }> | null {
  if (!sub || sub === "--help" || sub === "-h") return ok({ usage: PRODUCT_USAGE })
  if (!rest.includes("--help") && !rest.includes("-h")) return null
  return ok({ usage: ownValue(PRODUCT_SUB_USAGE, sub) ?? PRODUCT_USAGE })
}

const SUBCOMMANDS: Record<string, (pc: ProductCmdCtx) => Promise<Result<unknown>>> = {
  context: cmdProductContext,
  search: cmdProductSearch,
  read: cmdProductRead,
  library: cmdProductLibrary,
  init: cmdProductInit,
  "import-makekit": cmdProductImportMakekit,
  compare: cmdProductCompare,
  apply: cmdProductApply,
  "open-makekit": cmdProductOpenMakekit,
  open: cmdProductOpen,
  story: cmdProductStory,
  ask: cmdProductAsk,
  research: cmdProductResearch,
  status: cmdProductStatus,
  doc: cmdProductDoc,
  personas: cmdProductPersonas,
  initiative: cmdProductInitiative,
  prd: cmdProductPrd,
  check: cmdProductCheck,
}

export async function productCmd(ctx: Ctx, args: string[]): Promise<Result<unknown>> {
  const [sub, ...rest] = args
  const knowledge = isProductReadCommand(sub)
  if (!knowledge && !(await isMakekitInstalled(ctx))) {
    return err({ code: "bad_args", message: 'unknown command "product"' })
  }
  const help = productHelp(sub, rest)
  if (help !== null) return help
  const repo = knowledge ? await resolveProductKnowledgeRepo(ctx) : await resolveBoundRepo(ctx)
  if (!repo.ok) return repo
  const parsed = parseArgs(rest, [
    "name",
    "brief",
    "artifact",
    "screen",
    "if-match",
    "field",
    "value",
    "file",
    "id",
    "problem",
    "impact",
    "flow",
    "select",
    "source-revision",
    "use-source",
    "agent",
    "kind",
    "related",
    "limit",
    "cursor",
  ])
  const ifMatch =
    typeof parsed.flags["if-match"] === "string" ? parsed.flags["if-match"] : undefined
  const handler = sub && Object.hasOwn(SUBCOMMANDS, sub) ? SUBCOMMANDS[sub] : undefined
  if (!handler)
    return err({
      code: "bad_args",
      message: `unknown product subcommand "${sub}". ${PRODUCT_USAGE}`,
    })
  const result = await handler({ ctx, repo: repo.data, root: repo.data.root, parsed, ifMatch })
  // `story design` alone only reads.
  const { artifact, remove } = parsed.flags
  const read = sub === "story" && parsed.positional[0] === "design" && !artifact && !remove
  if (result.ok && sub && !read)
    await announceChange(ctx, repo.data, sub, parsed.positional[0] ?? "")
  return result
}

const PRODUCT_EDITS = [
  "doc/set",
  "doc/sync-agent",
  "personas/set",
  "initiative/create",
  "prd/sync",
  "story/edit",
  "story/design",
  "research/link",
  "research/unlink",
]

/** Registers the project a command set up, and tells open views what a change touched. */
async function announceChange(ctx: Ctx, repo: RepoRef, sub: string, verb: string): Promise<void> {
  const registers =
    ["init", "apply", "import-makekit"].includes(sub) ||
    (sub === "library" && ["link", "switch", "remove", "restore", "new"].includes(verb))
  if (registers) await registerProject(ctx, repo)
  if (!registers && !PRODUCT_EDITS.includes(`${sub}/${verb}`)) return
  const actor = detectAgent(ctx.env)
  await publishProductChange(
    ctx,
    repo.id,
    actor === "unknown" ? "CLI" : actor,
    verb === "sync-agent" ? verb : sub,
  )
}
