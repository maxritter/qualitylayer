// A card whose agent stopped mid-build waits for the person, as Home and the sidebar say. The Board
// only shows it: what is saved, and so what starts next, stays as it was.
import { expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { readProgress } from "../../src/core/board/progress.ts"
import type { BoardCard, BoardState } from "../../src/core/board/types.ts"
import { folderDoc, LAYOUT } from "../../src/core/docs/names.ts"
import { recordHook } from "../../src/core/live/record.ts"
import { repoIdFrom } from "../../src/core/paths.ts"
import { createRun, updateRun } from "../../src/core/run/registry.ts"
import { memCtx } from "../helpers/memCtx.ts"

const SLUG = "2026-12-22-stopped-build"

async function shownCard(pid: number) {
  const { ctx, commonDir, fs, repoRoot } = memCtx({
    env: { HOME: "/home/test", USERPROFILE: "/home/test", QUALITYLAYER_TASK: SLUG },
  })
  const dir = join(repoRoot, "docs", "plans", SLUG)
  fs.dirs.add(dir)
  fs.files.set(
    join(dir, folderDoc("plan")),
    `---\nlayout: ${LAYOUT}\nstage: implement\ntitle: Stopped build\nverification_failures: 0\n---\n`,
  )
  await recordHook(
    ctx,
    { session_id: "native", turn_id: "turn", hook_event_name: "UserPromptSubmit" },
    "",
    () => pid,
  )
  const id = repoIdFrom(commonDir)
  const card = { id: "B-1", task: `${id}~${SLUG}`, state: "active", stage: "implement" }
  const saved = { cards: [card as BoardCard] } as BoardState
  const shown = await readProgress(ctx, { id, root: repoRoot, commonDir }, saved)
  return shown.cards[0]
}

test("a stopped agent's card needs the person; a running one is building", async () => {
  const gone = Bun.spawn([process.execPath, "-e", ""])
  await gone.exited
  expect(await shownCard(gone.pid)).toMatchObject({ state: "needs-you", status: "Stopped" })
  expect(await shownCard(process.pid)).toMatchObject({ state: "active", status: "Building" })
})

test("a planner that ended before its first sign needs the person, unless a session took its place", async () => {
  const home = await mkdtemp(join(tmpdir(), "ql-board-planner-"))
  try {
    const { ctx: given, commonDir, fs, repoRoot } = memCtx()
    // The records of a run are real files.
    const ctx = { ...given, home }
    const dir = join(repoRoot, "docs", "plans", SLUG)
    fs.dirs.add(dir)
    fs.files.set(
      join(dir, folderDoc("plan")),
      `---\nlayout: ${LAYOUT}\nstage: plan\ntitle: Stopped plan\n---\n`,
    )
    const id = repoIdFrom(commonDir)
    const ref = `${id}~${SLUG}`
    const shown = async () => {
      const card = { id: "B-1", task: ref, state: "active", stage: "plan" } as BoardCard
      const saved = { cards: [card] } as BoardState
      return (await readProgress(ctx, { id, root: repoRoot, commonDir }, saved)).cards[0]
    }
    const run = createRun(home, {
      agent: "claude-code",
      cwd: home,
      idempotencyKey: "planner",
      purpose: { kind: "task", phase: "planning", task: ref },
      nativeSession: "first",
    })
    expect(await shown()).toMatchObject({ state: "active", status: "Planning" })
    updateRun(home, run.id, run.generation, { status: "stopped" })
    expect(await shown()).toMatchObject({ state: "needs-you", status: "Stopped" })
    updateRun(home, run.id, run.generation, {
      handedOff: { agent: "codex", session: "second", at: "", sequence: 0, told: true },
    })
    expect(await shown()).toMatchObject({ state: "active", status: "Planning" })
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})
