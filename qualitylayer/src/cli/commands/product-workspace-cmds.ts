import { createHash } from "node:crypto"
import { changeBoard } from "../../core/board/actions.ts"
import { readLedger } from "../../core/board/store.ts"
import { startBoardStory } from "../../core/board/story.ts"
import { compareMakekitFolder } from "../../core/product/import-makekit.ts"
import {
  type ActiveProductKnowledge,
  readActiveProductKnowledge,
} from "../../core/product/knowledge.ts"
import { activeProductSource, applyMakekitWithLibrary } from "../../core/product/library.ts"
import { productRef } from "../../core/product/reference.ts"
import { readProductWorkspace } from "../../core/product/store.ts"
import {
  editProductStory,
  findProductStory,
  openInMakekit,
  productLink,
  resolveResearchReferences,
  storyPatch,
  updateResearchLink,
} from "../../core/product/workspace-actions.ts"
import { registerProject } from "../../core/task/store.ts"
import { err, ok, type Result } from "../../ctx.ts"
import { appCmd } from "./app.ts"
import { askFromCli } from "./board-ask.ts"
import { storyDesignCmd } from "./product-story-design.ts"
import type { ProductCmdCtx } from "./product-subcommands.ts"

const bad = (message: string): Result<never> => err({ code: "bad_args", message })
const split = (value: string | boolean | undefined) =>
  typeof value === "string" ? value.split(",").filter(Boolean) : []

export async function cmdProductCompare(pc: ProductCmdCtx): Promise<Result<unknown>> {
  const [folder] = pc.parsed.positional
  if (!folder) return bad("Supply the MakeKit project folder.")
  return compareMakekitFolder(pc.root, folder, {
    artifactName:
      typeof pc.parsed.flags.artifact === "string" ? pc.parsed.flags.artifact : undefined,
  })
}

export async function cmdProductApply(pc: ProductCmdCtx): Promise<Result<unknown>> {
  const [folder] = pc.parsed.positional
  const revision = pc.ifMatch
  if (!folder || !revision)
    return bad("Supply the MakeKit project folder and comparison revision with --if-match.")
  let select = split(pc.parsed.flags.select)
  if (pc.parsed.flags.select === "all") {
    const compared = await compareMakekitFolder(pc.root, folder, {
      artifactName:
        typeof pc.parsed.flags.artifact === "string" ? pc.parsed.flags.artifact : undefined,
    })
    if (!compared.ok) return compared
    select = compared.data.changes
      .filter(({ state }) => state === "new" || state === "changed")
      .map(({ id }) => id)
  }
  return applyMakekitWithLibrary(pc.ctx, pc.repo, folder, {
    artifactName:
      typeof pc.parsed.flags.artifact === "string" ? pc.parsed.flags.artifact : undefined,
    revision,
    select,
    useSource: split(pc.parsed.flags["use-source"]),
  })
}

export async function cmdProductOpenMakekit(pc: ProductCmdCtx): Promise<Result<unknown>> {
  return openInMakekit(
    pc.ctx,
    pc.root,
    pc.parsed.positional[0] ?? (await activeProductSource(pc.ctx, pc.repo)),
  )
}

export async function cmdProductOpen(pc: ProductCmdCtx): Promise<Result<unknown>> {
  const [tab = "prd", record] = pc.parsed.positional
  if (!["prd", "brief", "personas", "research", "design", "makekit"].includes(tab))
    return bad("Choose one of prd, brief, personas, research, design or makekit.")
  const route = productLink(pc.repo.id, tab, record)
  if (pc.parsed.flags["no-open"] === true) return ok({ route })
  await registerProject(pc.ctx, pc.repo)
  return appCmd(pc.ctx, [...(pc.parsed.flags.browser === true ? ["pair"] : []), route.slice(2)])
}

export async function cmdProductResearch(pc: ProductCmdCtx): Promise<Result<unknown>> {
  const [action = "list", id, storyId] = pc.parsed.positional
  const workspace = await readProductWorkspace(pc.root)
  if (!workspace.ok) return workspace
  const { research, revision, researchLinks } = workspace.data
  if (action === "list") return ok({ records: research, revision, links: researchLinks })
  const selected = research.find((entry) => entry.id === id)
  if (!selected) return bad(`Unknown research record ${id ?? ""}`)
  if (action === "show")
    return ok({
      revision,
      record: selected,
      references: resolveResearchReferences(research, selected),
      route: productLink(pc.repo.id, "research", selected.id),
    })
  return (action === "link" || action === "unlink") && storyId
    ? updateResearchLink(pc.root, selected.id, storyId, action === "link", pc.ifMatch)
    : bad("usage: qualitylayer product research <list|show ID|link ID STORY|unlink ID STORY>")
}

export async function cmdProductStory(pc: ProductCmdCtx): Promise<Result<unknown>> {
  const [action, id, ...args] = pc.parsed.positional
  if (!id) return bad("Supply a Product story ID.")
  // Through the active Product, so a story of a linked MakeKit copy takes a design too.
  if (action === "design") return storyDesignCmd(pc, id)
  const workspace = await readProductWorkspace(pc.root)
  if (!workspace.ok) return workspace
  const story = findProductStory(workspace.data.prd.stories, id)
  if (!story) return bad(`Unknown Product story ${id}`)
  const contextId = workspace.data.contextId
  const ref = productRef("story", story.id, contextId)
  const linked: LinkedStory = {
    story,
    ref,
    route: productLink(pc.repo.id, "prd", story.id),
    matches: (card) =>
      card.context.some(
        (source) =>
          source.kind === "story" &&
          (source.ref === ref ||
            story.aliases?.some((alias) => source.ref === productRef("story", alias, contextId))),
      ),
  }
  const run = action && Object.hasOwn(STORY_ACTIONS, action) ? STORY_ACTIONS[action] : undefined
  return run
    ? run(pc, linked, { revision: workspace.data.revision, args })
    : bad("usage: qualitylayer product story <show|edit|design|add-to-board|start> ID")
}

type BoardCard = Awaited<ReturnType<typeof readLedger>>["cards"][number]
type LinkedStory = {
  story: NonNullable<ReturnType<typeof findProductStory>>
  ref: string
  route: string
  matches: (card: BoardCard) => boolean
}

const STORY_ACTIONS: Record<
  string,
  (
    pc: ProductCmdCtx,
    linked: LinkedStory,
    more: { revision: string; args: string[] },
  ) => Promise<Result<unknown>>
> = {
  start: (pc, { story }) => startBoardStory(pc.ctx, pc.repo, story.id),
  edit: (pc, { story }, { args }) => editStory(pc, story.id, args),
  show: (pc, linked, { revision }) => showStory(pc, linked, revision),
  "add-to-board": (pc, linked) => addStoryToBoard(pc, linked),
}

const cardRoute = (pc: ProductCmdCtx, card: string) =>
  `#/board/${encodeURIComponent(pc.repo.id)}/${encodeURIComponent(card)}`

async function editStory(pc: ProductCmdCtx, storyId: string, args: string[]) {
  try {
    const raw =
      typeof pc.parsed.flags.file === "string"
        ? await Bun.file(pc.parsed.flags.file).text()
        : args.join(" ")
    return editProductStory(pc.root, storyId, storyPatch(JSON.parse(raw)), pc.ifMatch)
  } catch {
    return bad("Supply the story patch as a JSON object or with --file.")
  }
}

async function showStory(
  pc: ProductCmdCtx,
  { story, route, matches }: LinkedStory,
  revision: string,
) {
  const linked = (await readLedger(pc.ctx, pc.repo)).cards.find(matches)
  return ok({
    story,
    revision,
    route,
    ...(linked ? { card: linked.id, boardRoute: cardRoute(pc, linked.id) } : {}),
  })
}

async function addStoryToBoard(pc: ProductCmdCtx, { story, ref, route, matches }: LinkedStory) {
  const board = await readLedger(pc.ctx, pc.repo)
  const resultFor = (card: string, revision: number) =>
    ok({ card, revision, storyRoute: route, route: cardRoute(pc, card) })
  const linked = board.cards.find(matches)
  if (linked) return resultFor(linked.id, board.revision)
  const changed = await changeBoard(
    pc.ctx,
    pc.repo,
    {
      op: "create",
      title: story.title.slice(0, 160),
      revision: board.revision,
      context: [
        {
          kind: "story",
          ref,
          text: story.title,
          revision: createHash("sha256").update(JSON.stringify(story)).digest("hex"),
        },
      ],
    },
    "Product",
  )
  // When another caller linked the story concurrently, return that existing card.
  const current = changed.ok ? changed.data : await readLedger(pc.ctx, pc.repo)
  const card = current.cards.find(matches)
  if (card) return resultFor(card.id, current.revision)
  return changed.ok
    ? bad("The Product story was saved without a linked card. Refresh and retry.")
    : changed
}

const RECORD_LOOKUPS: Record<string, (data: ActiveProductKnowledge, id: string) => unknown> = {
  prd: (data, id) => findProductStory(data.prd.stories, id),
  research: (data, id) => data.research.find((entry) => entry.id === id),
  personas: (data, id) => data.product.personas.find((entry) => entry.id === id),
  design: (data, id) =>
    data.design?.components[id] ?? data.design?.screens[id] ?? data.design?.flows[id],
}

export async function cmdProductAsk(pc: ProductCmdCtx): Promise<Result<unknown>> {
  const [tab = "prd", ...words] = pc.parsed.positional
  if (!["prd", "brief", "personas", "research", "design", "makekit"].includes(tab))
    return bad("Choose one of prd, brief, personas, research, design or makekit.")
  const id = typeof pc.parsed.flags.id === "string" ? pc.parsed.flags.id : undefined
  const agent = typeof pc.parsed.flags.agent === "string" ? pc.parsed.flags.agent : undefined
  const request = words.join(" ").trim()
  if (!request) return bad("Supply the request to send to Chat.")
  if (id) {
    const workspace = await readActiveProductKnowledge(pc.ctx, pc.repo)
    if (!workspace.ok) return workspace
    if (!RECORD_LOOKUPS[tab]?.(workspace.data, id))
      return bad("The selected Product record is unavailable.")
  }
  return askFromCli(pc.ctx, pc.repo, `Product · ${tab}${id ? ` · ${id}` : ""}`, request, agent)
}
