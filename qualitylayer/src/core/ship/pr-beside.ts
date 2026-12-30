// A task's other pull requests: one change can need one in a second repository. Each is followed like the
// task's own, as a task of its own to every reader: its record, watch and wake-ups lie in a folder of
// theirs. `pull-requests-beside.json` keeps their addresses and which side of the task's own they merge.

import { createHash } from "node:crypto"
import { join } from "node:path"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { projectRuntimeDir } from "../paths.ts"
import type { Task } from "../task/store.ts"
import { requestName } from "./pr-address.ts"
import { readPullRequestRecord, recordPath } from "./pr-record.ts"
import { isRecord, rowsOf } from "./pr-record-rows.ts"

/** When it merges, seen from the task's own request. */
export type MergeOrder = "before" | "after" | "any"
const ORDERS: readonly unknown[] = ["before", "after", "any"]

type Kept = { url: string; order: MergeOrder }
type BesideTask = Task & { beside: { owner: Task; order: MergeOrder } }

export const isBeside = (task: object): task is BesideTask => "beside" in task
/** The task itself, also for one of its requests beside its own. */
export const ownerOf = (task: Task): Task => (isBeside(task) ? task.beside.owner : task)

const listPath = (task: Pick<Task, "runtimeDir">) =>
  join(task.runtimeDir, "pull-requests-beside.json")

async function readList(ctx: Ctx, task: Pick<Task, "runtimeDir">): Promise<Kept[]> {
  try {
    return rowsOf(
      JSON.parse(await ctx.fs.readFile(listPath(task))),
      (row): row is Kept =>
        isRecord(row) && typeof row.url === "string" && ORDERS.includes(row.order),
    )
  } catch {
    return []
  }
}

function besideTask(owner: Task, { url, order }: Kept): BesideTask {
  const name = createHash("sha256").update(url).digest("hex").slice(0, 12)
  const folder = join(owner.runtimeDir, "pull-requests", name)
  const { branch: _own, ...task } = owner
  return { ...task, dir: folder, runtimeDir: folder, beside: { owner, order } }
}

/** Every request of the task as a task of its own, in the order they merge; those without one come last. */
export async function requestTasks(ctx: Ctx, task: Task): Promise<Task[]> {
  const beside = (await readList(ctx, task)).map((kept) => besideTask(task, kept))
  const at = (order: MergeOrder) => beside.filter((each) => each.beside.order === order)
  return [...at("before"), task, ...at("after"), ...at("any")]
}

/** The request named by its address, its number or its repository; the task's own when none is named. */
export async function requestTask(ctx: Ctx, task: Task, which?: string): Promise<Result<Task>> {
  if (which === undefined) return ok(task)
  const all = await requestTasks(ctx, task)
  const names = await Promise.all(
    all.map(async (each) => {
      const { url = "", number = null } = (await readPullRequestRecord(ctx, each)) ?? {}
      return [url, String(number), requestName(url, null), requestName(url, number)]
    }),
  )
  const found = all.filter((_, at) => names[at]?.includes(which))
  const [only] = found
  if (only !== undefined && found.length === 1) return ok(only)
  const known = names.map(([url]) => url).join(", ")
  return err({
    code: "bad_args",
    message: `${only === undefined ? "No" : "More than one"} pull request of this task is "${which}". Name one by its address: ${known}`,
  })
}

/** The request that has to merge before this one and has not: null when nothing stands before it. */
export async function mergesAfter(ctx: Ctx, request: Task): Promise<string | null> {
  if (isBeside(request) && request.beside.order === "any") return null
  for (const earlier of await requestTasks(ctx, ownerOf(request))) {
    if (earlier.runtimeDir === request.runtimeDir) return null
    const record = await readPullRequestRecord(ctx, earlier)
    if (record !== null && record.state !== "merged") return requestName(record.url, record.number)
  }
  return null
}

const ADDRESS = /^https:\/\/[^\s/@?#]+\/[^\s@?#]+\/(?:pull|pull-requests|merge_requests)\/\d+/

const writeList = (ctx: Ctx, task: Task, list: Kept[]) =>
  ctx.fs.atomicWrite(listPath(task), `${JSON.stringify(list, null, 2)}\n`)

/** Follow another pull request with the task; one that is kept already takes the new order. */
export async function addRequest(
  ctx: Ctx,
  task: Task,
  given: string,
  order: MergeOrder,
): Promise<Result<Task>> {
  const own = await readPullRequestRecord(ctx, task)
  const url = ADDRESS.exec(given.trim())?.[0]
  if (own === null)
    return err({ code: "bad_args", message: "This task has no pull request of its own yet." })
  if (url === undefined || url === own.url)
    return err({
      code: "bad_args",
      message: "Name the https address of another pull request, as its page has it.",
    })
  const kept = await readList(ctx, task)
  await writeList(ctx, task, [...kept.filter((each) => each.url !== url), { url, order }])
  const added = besideTask(task, { url, order })
  if ((await readPullRequestRecord(ctx, added)) === null) {
    await ctx.fs.mkdir(added.runtimeDir)
    await ctx.fs.atomicWrite(recordPath(added), `${JSON.stringify({ url })}\n`)
  }
  return ok(added)
}

/** Stop following a request beside the task's own; nothing changes on its host. */
export async function dropRequest(ctx: Ctx, request: Task): Promise<Result<null>> {
  const { url } = (await readPullRequestRecord(ctx, request)) ?? {}
  if (!isBeside(request))
    return err({ code: "bad_args", message: "The task's own pull request stays with it." })
  const { owner } = request.beside
  await writeList(
    ctx,
    owner,
    (await readList(ctx, owner)).filter((each) => each.url !== url),
  )
  return ok(null)
}

const alike = (url: string) => url.toLowerCase().replace(/\/+$/, "")

/** Every request a task on this computer follows. */
async function* requestsHere(ctx: Ctx): AsyncGenerator<Task> {
  const names = (folder: string) => ctx.fs.readdir(folder).catch(() => [])
  for (const project of await names(projectRuntimeDir(ctx, ""))) {
    const tasks = join(projectRuntimeDir(ctx, project), "tasks")
    for (const slug of await names(tasks)) {
      const runtimeDir = join(tasks, slug)
      yield* await requestTasks(ctx, { dir: runtimeDir, runtimeDir } as Task)
    }
  }
}

/** Why the request at this address may not merge now, from every task on this computer that follows it. */
export async function whyNotMerged(ctx: Ctx, url: string): Promise<string | null> {
  for await (const request of requestsHere(ctx)) {
    const record = await readPullRequestRecord(ctx, request)
    if (record === null || alike(record.url) !== alike(url)) continue
    if (record.hold) return `It is on hold: ${record.hold.reason}`
    const first = await mergesAfter(ctx, request)
    if (first !== null) return `${first} has to merge first.`
  }
  return null
}
