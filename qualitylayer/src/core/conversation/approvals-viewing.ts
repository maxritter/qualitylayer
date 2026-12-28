import type { Ctx } from "../../ctx.ts"
import { isNativeAgent, type NativeAgent } from "../agents/ids.ts"
import { keyOf } from "../task/binding.ts"

/** The view is alive while a read by a browser that may answer is this fresh; only such reads renew it. */
export const VIEW_LEASE_MS = 15_000
/** A hook that finds the view open waits this long for a read after it left its request, else the agent asks. */
export const VIEW_CONFIRM_MS = 4_000
/** While a request waits, its hook writes its beat file this often, so a live view reads. */
export const HOOK_BEAT_MS = 4_000
/** A marker not renewed for this long is leftover: the view is not open, and its folder goes. */
export const VIEW_MAX_MS = 12 * 60 * 60_000
/** A request nobody answered is dropped after this long; the hook gives up sooner. */
export const PENDING_MAX_MS = 10 * 60_000
/** How long the hook waits for an answer before the agent's dialog takes over. */
export const WAIT_MAX_MS = 9 * 60_000
/** The same for a request the App cannot show whole: it can only be denied there, so its agent soon asks. */
export const CUT_WAIT_MS = 60_000

const MAX_FOLDERS = 200

export type ApprovalWhere = { agent: NativeAgent; session: string }

/** When the view first opened on a session, and when a browser that may answer last read it. */
export type Viewing = { openedAt: number; at: number }

export const approvalRoot = (ctx: Ctx) => `${ctx.home}/approvals`
export const approvalFolder = (ctx: Ctx, w: ApprovalWhere) =>
  `${approvalRoot(ctx)}/${w.agent}-${keyOf(w.session)}`
export const pendingFile = (ctx: Ctx, w: ApprovalWhere, id: string) =>
  `${approvalFolder(ctx, w)}/pending/${id}.json`
export const beatFile = (ctx: Ctx, w: ApprovalWhere, id: string) =>
  `${approvalFolder(ctx, w)}/beats/${id}.json`
export const decisionFile = (ctx: Ctx, w: ApprovalWhere, id: string) =>
  `${approvalFolder(ctx, w)}/decisions/${id}.json`

export const validApprovalId = (id: unknown): id is string =>
  typeof id === "string" && /^[a-f0-9]{32}$/.test(id)
export const validApprovalSession = (session: unknown): session is string =>
  typeof session === "string" && /^[A-Za-z0-9_.-]{1,128}$/.test(session)
export const isApprovalObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)

export async function readApprovalJson(ctx: Ctx, path: string): Promise<unknown> {
  try {
    return JSON.parse(await ctx.fs.readFile(path))
  } catch {
    return null
  }
}

export async function writeApprovalJson(ctx: Ctx, path: string, value: unknown): Promise<void> {
  await ctx.fs.atomicWrite(path, `${JSON.stringify(value)}\n`)
}

/** Owner-only folders, created with the parents the first write needs. */
export async function ensureApprovalDir(ctx: Ctx, path: string): Promise<void> {
  await ctx.fs.mkdir(path, { mode: 0o700 })
}

const finite = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value)

async function readMarker(ctx: Ctx, dir: string): Promise<Viewing | null> {
  const row = await readApprovalJson(ctx, `${dir}/viewing.json`)
  if (!isApprovalObject(row) || !finite(row.at)) return null
  return { openedAt: finite(row.openedAt) ? row.openedAt : row.at, at: row.at }
}

/** A marker from the future is not trusted; a small skew between processes is. */
const readable = (marker: Viewing, now: number) => now >= marker.at - 1_000

/** Folders of sessions nobody viewed for a day, with nothing waiting, go; bounded per call. */
async function forgetOldFolders(ctx: Ctx): Promise<void> {
  try {
    const now = ctx.clock.now()
    for (const name of (await ctx.fs.readdir(approvalRoot(ctx))).slice(0, MAX_FOLDERS)) {
      const dir = `${approvalRoot(ctx)}/${name}`
      const row = await readApprovalJson(ctx, `${dir}/viewing.json`)
      const at = isApprovalObject(row) && typeof row.at === "number" ? row.at : 0
      if (now - at > VIEW_MAX_MS) await ctx.fs.remove(dir)
    }
  } catch {
    // Housekeeping only.
  }
}

/** A browser that may answer read the view: the view is open (since its first read) and alive now. */
export async function markViewing(ctx: Ctx, agent: NativeAgent, session: string): Promise<void> {
  try {
    if (!isNativeAgent(agent) || !validApprovalSession(session)) return
    const dir = approvalFolder(ctx, { agent, session })
    const now = ctx.clock.now()
    let openedAt = now
    if (await ctx.fs.exists(dir)) {
      const before = await readMarker(ctx, dir)
      if (before !== null && now - before.at <= VIEW_MAX_MS) openedAt = before.openedAt
    } else {
      await ensureApprovalDir(ctx, approvalRoot(ctx))
      await forgetOldFolders(ctx)
      await ensureApprovalDir(ctx, dir)
    }
    await writeApprovalJson(ctx, `${dir}/viewing.json`, { openedAt, at: now })
  } catch {
    // Not seen as viewed means the agent asks in its own window, which is safe.
  }
}

/** The marker of a session's view, or null when it is not open (never opened, closed, or long forgotten). */
export async function readViewing(
  ctx: Ctx,
  agent: NativeAgent,
  session: string,
  now: number = ctx.clock.now(),
): Promise<Viewing | null> {
  try {
    if (!isNativeAgent(agent) || !validApprovalSession(session)) return null
    const marker = await readMarker(ctx, approvalFolder(ctx, { agent, session }))
    return marker !== null && now - marker.at <= VIEW_MAX_MS && readable(marker, now)
      ? marker
      : null
  } catch {
    return null
  }
}

/** Whether the view is open on this session: it was read and has not said it closed. It may be idle or gone. */
export async function isOpen(
  ctx: Ctx,
  agent: NativeAgent,
  session: string,
  now: number = ctx.clock.now(),
): Promise<boolean> {
  return (await readViewing(ctx, agent, session, now)) !== null
}

/** Whether the view is alive: a browser that may answer read it in the last few seconds. */
export async function isViewed(
  ctx: Ctx,
  agent: NativeAgent,
  session: string,
  now: number = ctx.clock.now(),
): Promise<boolean> {
  const marker = await readViewing(ctx, agent, session, now)
  return marker !== null && now - marker.at <= VIEW_LEASE_MS
}

/** The Conversation view closed (or its window did): a waiting hook then leaves the question to the agent. */
export async function stopViewing(ctx: Ctx, agent: NativeAgent, session: string): Promise<void> {
  try {
    if (!isNativeAgent(agent) || !validApprovalSession(session)) return
    await ctx.fs.remove(`${approvalFolder(ctx, { agent, session })}/viewing.json`)
  } catch {
    // Already gone.
  }
}

/** Every open marker goes: no window survives a server start, so nothing is looked at yet. */
export async function stopAllViewing(ctx: Ctx): Promise<void> {
  try {
    for (const name of (await ctx.fs.readdir(approvalRoot(ctx))).slice(0, MAX_FOLDERS))
      await ctx.fs.remove(`${approvalRoot(ctx)}/${name}/viewing.json`)
  } catch {
    // No folder yet, or housekeeping only.
  }
}
