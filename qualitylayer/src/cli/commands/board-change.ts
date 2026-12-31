// The changes `qualitylayer board` makes to a card: its flags as one Board action, sent to the ledger, or
// to this computer's server when the card's task is on another machine.

import { detectAgent } from "../../core/agents/detect.ts"
import { isNativeAgent } from "../../core/agents/ids.ts"
import { changeBoard, getCard } from "../../core/board/actions.ts"
import { type Actor, taskNow } from "../../core/board/origin.ts"
import { boardSources } from "../../core/board/sources.ts"
import { readLedger, snapshot } from "../../core/board/store.ts"
import type { BoardAction, BoardCard, BoardContext } from "../../core/board/types.ts"
import type { RepoRef } from "../../core/paths.ts"
import { mayLoosen } from "../../core/run/asked-to-loosen.ts"
import { type PersonAsked, personAsked, type Said } from "../../core/run/person-asked.ts"
import { type Ctx, ok, type Result } from "../../ctx.ts"
import { manageTask } from "../../server/board-tasks.ts"
import { cardFactory } from "./board-factory.ts"
import { askBoardServer } from "./board-server.ts"
import { chooseFolder, machineId } from "./board-targets.ts"
import { withWords } from "./shared.ts"

export type Flags = Record<string, string | true>
export type CardCall = {
  ctx: Ctx
  repo: RepoRef
  op: string
  id: string | undefined
  flags: Flags
  params: string[]
  /** The command as it was typed, to be shown again. */
  typed: string
}

function requireActionFlags(op: string, f: Record<string, string>, params: string[]) {
  if (
    op === "assign" &&
    ![f.agent, f.machine, f.branch, f.folder, f.factory, params[0]].some(Boolean)
  )
    throw Error(
      "Specify --agent <id>, --machine <id|this>, --branch <name|default>, --folder <path>, or --factory <ref|default>.",
    )
  if (op === "depend" && !f["depends-on"]) throw Error("Specify --depends-on <B-2|none>.")
}

const nullWhen = (value: string, ...words: string[]) => (words.includes(value) ? null : value)

function applyActionFlags(action: BoardAction, f: Record<string, string>, flags: Flags) {
  if (f.confirm) action.confirm = f.confirm
  if (f.label !== undefined) action.label = nullWhen(f.label, "none")
  for (const key of ["agent", "priority", "title"] as const) if (f[key]) action[key] = f[key]
  if (f.branch) action.branch = nullWhen(f.branch, "default", "none")
  if (flags["allow-origin-behind"] === true) action.allowOriginBehind = true
  if (f["if-match"]) action.revision = Number(f["if-match"])
  if (f["request-id"]) action.requestId = f["request-id"]
  if (f.note) action.context = [{ kind: "note", text: f.note }]
  if (f["depends-on"]) action.dependsOn = nullWhen(f["depends-on"], "none")
  if (f.index) action.index = Number(f.index)
}

async function linkContext(
  ctx: Ctx,
  repo: RepoRef,
  f: Record<string, string>,
): Promise<BoardContext[]> {
  const selected = f.ref
    ? (await boardSources(ctx, repo)).find((x) => x.ref === f.ref)
    : { kind: (f.kind ?? "note") as BoardContext["kind"], text: f.text ?? "" }
  if (!selected) throw Error("Choose a reference from qualitylayer board sources.")
  return [
    {
      ...selected,
      ...(f.section ? { section: f.section } : {}),
      ...(f.source ? { source: f.source } : {}),
    },
  ]
}

/** The card's own task, for an operation on it; whether that task is on another machine. */
async function nameTask({ ctx, repo, op, id }: CardCall, action: BoardAction): Promise<boolean> {
  if (!["archive-task", "delete-task", "restore-task"].includes(op)) return false
  const current = await readLedger(ctx, repo)
  const card = getCard(current, id)
  action.ref = card.task
  action.revision = current.revision
  return card.remote !== undefined
}

/** Where and how the card starts: its machine, that machine's folder, and its factory. */
async function applyTarget(
  { ctx, repo, id, flags, params, typed }: CardCall,
  action: BoardAction,
): Promise<Said | null> {
  const f = flags as Record<string, string>
  if (f.machine) action.machine = await machineId(ctx, f.machine)
  const card = id ? getCard(await readLedger(ctx, repo), id) : undefined
  let said: Said | null = null
  const factory = await cardFactory(ctx, repo, { named: f.factory, params, card }, async (less) => {
    const agreed = await mayLoosen(ctx, less, {
      asked: f.asked,
      command: typed,
      acts: { names: [card?.title ?? "", f.title ?? "", f.text ?? ""] },
    })
    if (!agreed.ok) throw Error(agreed.error.message)
    said = agreed.data
  })
  if (factory !== undefined) action.factory = factory
  if (!f.folder) return said
  const machine = action.machine === undefined ? card?.machine : action.machine
  if (!machine) throw Error("--folder is a folder on another machine: name it with --machine <id>.")
  await chooseFolder(ctx, repo, machine, f.folder)
  return said
}

/** Who runs this; for a new idea with the workflow task the agent's session works on. */
export async function actorHere(ctx: Ctx, repo: RepoRef, creates = true): Promise<Actor> {
  const name = detectAgent(ctx.env)
  if (!isNativeAgent(name)) return { name: "CLI" }
  return { name, ...(creates && { task: await taskNow(ctx, repo) }) }
}

async function send({ ctx, repo }: CardCall, action: BoardAction, elsewhere: boolean) {
  if (elsewhere) {
    const actor = detectAgent(ctx.env)
    // The server holds the connection to the machine the task is on.
    await askBoardServer(ctx, repo, actor === "unknown" ? "" : `?by=${actor}`, action)
    return ok(snapshot(await readLedger(ctx, repo)))
  }
  return changeBoard(
    ctx,
    repo,
    action,
    await actorHere(ctx, repo, !action.id),
    (op, ref, remote) => {
      if (remote) throw Error("The task moved to another machine. Run the command again.")
      return manageTask(ctx, op, ref)
    },
  )
}

/** What only the person does with a card. */
const DECIDED: Record<string, string> = {
  "archive-task": "archives a task",
  "delete-task": "deletes a task",
  "delete-idea": "deletes an idea",
}

const cardNames = ({ id, title, task }: BoardCard): string[] => [
  title,
  id,
  ...(task ? [task, task.slice(task.indexOf("~") + 1)] : []),
]

async function decidedCard(
  { ctx, repo, op, id, flags }: CardCall,
  what: string,
): Promise<Result<PersonAsked>> {
  const ledger = await readLedger(ctx, repo)
  const card = getCard(ledger, id)
  return personAsked(ctx, {
    quote: typeof flags.asked === "string" ? flags.asked : undefined,
    what,
    about: {
      task: card.task ?? null,
      names: cardNames(card),
      others: async () => {
        const others = ledger.cards.filter((other) => other.id !== card.id)
        return { names: others.flatMap(cardNames), several: others.length > 0 }
      },
    },
    undoable: op === "archive-task",
  })
}

export async function changeCard(call: CardCall): Promise<Result<unknown>> {
  const { ctx, repo, op, id, flags, params } = call
  const f = flags as Record<string, string>
  requireActionFlags(op, f, params)
  const action: BoardAction = { op: op === "assign" || op === "depend" ? "edit" : op }
  if (id) action.id = id
  if (f.ref) action.ref = f.ref
  const what = DECIDED[op]
  if (what !== undefined) {
    const allowed = await decidedCard(call, what)
    if (!allowed.ok) return allowed
  }
  const elsewhere = await nameTask(call, action)
  applyActionFlags(action, f, flags)
  const placed = f.machine || f.factory || f.folder || params.length > 0
  const said = placed ? await applyTarget(call, action) : null
  if (op === "link") action.context = await linkContext(ctx, repo, f)
  const changed = await send(call, action, elsewhere)
  if (!changed.ok || said !== null) return withWords(changed, said)
  // The change in its Activity line; the whole Board again would only cost the agent.
  const [last] = changed.data.activity
  return { ...changed, terminalText: last?.text ?? "Changed." }
}
