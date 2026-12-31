import { getCard } from "../../core/board/actions.ts"
import { waitingFor } from "../../core/board/search.ts"
import { boardSources } from "../../core/board/sources.ts"
import { readLedger } from "../../core/board/store.ts"
import { type RepoRef, resolveBoundRepo } from "../../core/paths.ts"
import { typedAs } from "../../core/run/asked-to-loosen.ts"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { boardsLines } from "../plain-lines.ts"
import { appCmd } from "./app.ts"
import { askFromCli } from "./board-ask.ts"
import { type CardCall, changeCard, type Flags } from "./board-change.ts"
import { createCards } from "./board-create.ts"
import { nextCard, READ_OPS, readBoard, selectCards } from "./board-read.ts"
import { readTargets } from "./board-targets.ts"
import { parseArgs } from "./shared.ts"
import { splitParams } from "./task-start-words.ts"

const help = `qualitylayer board <action> [B-1] --json
Across projects: list, search, activity, pending, history and open accept --all. Run edits in the card’s project.
Open: open [B-1] [--browser|--no-open], ask [B-1] --text <request> [--agent <id>], link-task --ref <project~task>
Read: next [--label <name>] gives the first idea that waits for nothing, with its context; it starts nothing. list [--state <state>] [--label <name>] [--filter all|blocked|needs-you|high|archived] [--agent <id>] [--machine <id|this>], show B-1, search <text>, activity, history, pending, sources
Targets: targets [--branch <name>] lists branches here, paired machines and this project's folders on them; targets --machine <id> [--path <folder>] lists folders there
Edit: create --title <outcome> [--note <text>] [--label <version or topic>] [--machine <id|this>] [--branch <name>] [--allow-origin-behind] [--factory <ref|default>] [--param <key>=<value>]..., edit B-1 [--label <name|none>], archive B-1, restore B-1
Several at once: create --from <file.yaml|file.json|->, a list of up to 50 ideas in the Board's order: title, note, priority, label, agent, and after: the id of another entry or a card such as B-7. All are saved, or none.
Context: link B-1 --kind note --text <text> [--source <name>], link B-1 --ref <source ref>, unlink B-1 --index 0
Order: assign B-1 [--agent <id>] [--machine <id|this>] [--branch <name|default>] [--folder <path on that machine, for every card of this project>] [--factory <ref|default>] [--param <key>=<value>]..., depend B-1 --depends-on <B-2|none>, reorder B-1 --index 0
Workflow: archive-task B-1, restore-task B-1, delete-task B-1 --confirm B-1. Missing link: recover B-1 or archive-missing B-1. Delete an archived idea with delete-idea B-1 --confirm B-1. Agents need --asked "<their exact words>" to archive a task, delete a task or idea, or switch a review off with --param.
Take one yourself: task start "<title>" --card B-1 plans it in your session.
Planning: start B-1 [--factory <ref|default>] [--param <key>=<value>]..., withdraw B-1, pause, resume, retry B-1
Use --priority high|normal|low, --if-match <revision>, --request-id <unique-id>. Starting work uses agent time. Only the person approves.`
const fields = [
  "agent",
  "machine",
  "branch",
  "title",
  "label",
  "from",
  "note",
  "priority",
  "source",
  "text",
  "index",
  "kind",
  "ref",
  "section",
  "depends-on",
  "request-id",
  "confirm",
  "asked",
  "if-match",
  "filter",
  "query",
  "state",
  "factory",
  "folder",
  "path",
]
/** The flags that only some operations take. */
const ONLY: Record<string, readonly string[]> = {
  factory: ["create", "edit", "assign", "start"],
  folder: ["assign"],
  from: ["create"],
  note: ["create"],
  label: ["create", "edit", "list", "search", "history", "pending", "next"],
  path: ["targets"],
}

async function acrossProjects(ctx: Ctx, { op, id, flags, typed }: Omit<CardCall, "ctx" | "repo">) {
  if (op === "open" && !id)
    return flags["no-open"]
      ? ok({ route: "#/board" })
      : appCmd(ctx, [...(flags.browser ? ["pair"] : []), "board"])
  if (!["list", "search", "history", "activity", "pending"].includes(op))
    throw Error(
      "Choose one project before opening or changing a card. Run this command in its checkout without --all.",
    )
  const { collectBoards } = await import("../../server/board-collection.ts")
  const { boards, unavailable } = await collectBoards(ctx)
  const refOf = ({ project, name, board }: (typeof boards)[number]) => ({
    project,
    name,
    revision: board.revision,
  })
  if (op === "activity")
    return ok({
      unavailable,
      boards: boards.map((entry) => ({ ...refOf(entry), activity: entry.board.activity })),
    })
  const waits = new Map(boards.map((entry) => [entry.project, waitingFor(entry.board)]))
  const listed = boards.map((entry) => {
    const { board } = entry
    selectCards(board, op, id, flags as Record<string, string>)
    return { ...refOf(entry), paused: board.paused, cards: board.cards }
  })
  return {
    ok: true as const,
    data: { unavailable, boards: listed },
    terminalText: boardsLines(listed, waits, { unavailable, command: typed }),
  }
}

function checkFlags(op: string, flags: Flags, params: string[]) {
  for (const [key, ops] of Object.entries(ONLY))
    if ((flags[key] !== undefined || (key === "factory" && params.length > 0)) && !ops.includes(op))
      throw Error(
        `${key === "factory" ? "--factory and --param go" : `--${key} goes`} with board ${ops.join(", ")}.`,
      )
  for (const [key, value] of Object.entries(flags))
    if (
      !["browser", "no-open", "all", "allow-origin-behind"].includes(key) &&
      (!fields.includes(key) || value === true)
    )
      throw Error(`Check --${key} with qualitylayer board help.`)
}

async function openCard(ctx: Ctx, repo: RepoRef, id: string | undefined, flags: Flags) {
  if (id) getCard(await readLedger(ctx, repo), id)
  const route = `board/${encodeURIComponent(repo.id)}${id ? `/${id}` : ""}`
  return flags["no-open"]
    ? ok({ route: `#/${route}` })
    : appCmd(ctx, [...(flags.browser ? ["pair"] : []), route])
}

async function askAbout({ ctx, repo, id, flags }: CardCall) {
  const f = flags as Record<string, string>
  if (id) getCard(await readLedger(ctx, repo), id)
  return askFromCli(ctx, repo, id ? `Board · ${id}` : "Board", f.text ?? "", f.agent)
}

const OPS = new Map<string, (call: CardCall) => Promise<Result<unknown>>>([
  ["open", ({ ctx, repo, id, flags }) => openCard(ctx, repo, id, flags)],
  ["ask", askAbout],
  ["create", createCards],
  ["next", nextCard],
  ["targets", ({ ctx, repo, flags }) => readTargets(ctx, repo, flags as Record<string, string>)],
  ["sources", async ({ ctx, repo }) => ok({ sources: await boardSources(ctx, repo) })],
  ...READ_OPS.map((op) => [op, (call: CardCall) => readBoard(call, op)] as const),
])

async function runOp(ctx: Ctx, call: Omit<CardCall, "ctx" | "repo">): Promise<Result<unknown>> {
  checkFlags(call.op, call.flags, call.params)
  if (call.flags.all) return acrossProjects(ctx, call)
  const repo = await resolveBoundRepo(ctx)
  if (!repo.ok) return repo
  return (OPS.get(call.op) ?? changeCard)({ ctx, repo: repo.data, ...call })
}

export async function boardCmd(ctx: Ctx, args: string[]): Promise<Result<unknown>> {
  const split = splitParams(args)
  if (!split.ok) return split
  const { params, rest } = split.data
  const {
    positional: [op, id],
    flags,
  } = parseArgs(rest, fields)
  if (!op || op === "help" || flags.help || flags.h) return ok({ usage: help })
  try {
    return await runOp(ctx, { op, id, flags, params, typed: typedAs(["board", ...args]) })
  } catch (e) {
    return err({ code: "bad_args", message: e instanceof Error ? e.message : help })
  }
}
